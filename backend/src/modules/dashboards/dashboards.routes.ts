import { Router } from 'express';
import { DateFilterPreset } from '@zoltree/shared';
import { serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { dashboardsService } from './dashboards.service.js';

export const dashboardsRouter = Router();
dashboardsRouter.use(authenticate, requireOrg);

dashboardsRouter.get(
  '/company',
  requirePermission('dashboard:company'),
  asyncHandler(async (req, res) => {
    const preset = (typeof req.query.preset === 'string' ? req.query.preset : 'MONTHLY') as DateFilterPreset;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const data = await dashboardsService.getCompanyDashboard(req.ctx!, { preset, from, to });
    res.json(serializeJsonSafe(data));
  })
);

dashboardsRouter.get(
  '/projects/:projectId',
  asyncHandler(async (req, res) => {
    const preset = (typeof req.query.preset === 'string' ? req.query.preset : 'MONTHLY') as DateFilterPreset;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const data = await dashboardsService.getProjectDashboard(req.ctx!, paramStr(req.params.projectId), {
      preset,
      from,
      to,
    });
    res.json(serializeJsonSafe(data));
  })
);
