import { Router } from 'express';
import { z } from 'zod';
import { BillingMethod, BudgetCategory, DayWorkStatus, ProjectRole, ProjectStatus } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { assertProjectAccess, authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { projectsService } from './projects.service.js';

export const projectsRouter = Router();
projectsRouter.use(authenticate, requireOrg);

const createProjectSchema = z.object({
  referenceNo: z.string().min(1).max(30),
  name: z.string().min(2).max(120),
  projectType: z.string().max(80).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  expectedCompletionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
  estimatedBudgetMajor: z.union([z.string(), z.number()]).optional(),
  contractAmountMajor: z.union([z.string(), z.number()]).optional(),
  billingMethod: z.nativeEnum(BillingMethod).optional(),
  managerUserId: z.string().optional(),
  supervisorIds: z.array(z.string()).optional(),
  clientId: z.string().optional(),
  description: z.string().max(2000).optional(),
  ownerName: z.string().max(120).optional(),
  ownerPhone: z.string().max(30).optional(),
  ownerEmail: z.string().email().optional().or(z.literal('')),
  ownerAddress: z.string().max(500).optional(),
});

projectsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as ProjectStatus) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const projects = await projectsService.listProjects(req.ctx!, { status, search });
    res.json(serializeJsonSafe({ projects }));
  })
);

projectsRouter.post(
  '/',
  requirePermission('projects:create'),
  asyncHandler(async (req, res) => {
    const body = createProjectSchema.parse(req.body);
    const project = await projectsService.createProject(req.ctx!, {
      ...body,
      ownerEmail: body.ownerEmail || undefined,
    });
    res.status(201).json(serializeJsonSafe({ project }));
  })
);

projectsRouter.get(
  '/clients',
  asyncHandler(async (req, res) => {
    const clients = await prisma.client.findMany({
      where: { organizationId: req.ctx!.organizationId! },
      orderBy: { name: 'asc' },
    });
    res.json(serializeJsonSafe({ clients }));
  })
);

projectsRouter.post(
  '/clients',
  requirePermission('projects:create'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        phone: z.string().max(30).optional(),
        email: z.string().email().optional(),
        address: z.string().max(500).optional(),
        gstin: z.string().max(30).optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);

    const client = await prisma.client.create({
      data: { organizationId: req.ctx!.organizationId!, ...body },
    });
    res.status(201).json(serializeJsonSafe({ client }));
  })
);

projectsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const project = await projectsService.getProjectById(req.ctx!, paramStr(req.params.id));
    res.json(serializeJsonSafe({ project }));
  })
);

projectsRouter.patch(
  '/:id',
  requirePermission('projects:edit'),
  asyncHandler(async (req, res) => {
    const body = createProjectSchema.partial().parse(req.body);
    const project = await projectsService.updateProject(req.ctx!, paramStr(req.params.id), {
      ...body,
      ownerEmail: body.ownerEmail || undefined,
    });
    res.json(serializeJsonSafe({ project }));
  })
);

projectsRouter.post(
  '/:id/archive',
  requirePermission('projects:archive'),
  asyncHandler(async (req, res) => {
    const project = await projectsService.updateProject(req.ctx!, paramStr(req.params.id), {
      status: 'ARCHIVED',
    });
    res.json(serializeJsonSafe({ project }));
  })
);

projectsRouter.put(
  '/:id/location',
  requirePermission('projects:capture_location'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        accuracyMeters: z.number().min(0).optional(),
      })
      .parse(req.body);
    const project = await projectsService.saveGpsLocation(req.ctx!, paramStr(req.params.id), body);
    res.json(serializeJsonSafe({ project }));
  })
);

projectsRouter.post(
  '/:id/members',
  requirePermission('projects:edit'),
  asyncHandler(async (req, res) => {
    const projectId = paramStr(req.params.id);
    assertProjectAccess(req.ctx!, projectId);
    const body = z
      .object({
        userId: z.string().min(1),
        projectRole: z.nativeEnum(ProjectRole),
      })
      .parse(req.body);
    const member = await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId, userId: body.userId } },
      update: { projectRole: body.projectRole },
      create: {
        organizationId: req.ctx!.organizationId!,
        projectId,
        userId: body.userId,
        projectRole: body.projectRole,
      },
    });
    res.status(201).json(serializeJsonSafe({ member }));
  })
);

projectsRouter.put(
  '/:id/budgets',
  requirePermission('projects:edit'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        category: z.nativeEnum(BudgetCategory),
        allocatedAmountMajor: z.union([z.string(), z.number()]),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);
    const budget = await projectsService.upsertBudgetLine(
      req.ctx!,
      paramStr(req.params.id),
      body.category,
      body.allocatedAmountMajor,
      body.notes
    );
    res.json(serializeJsonSafe({ budget }));
  })
);

projectsRouter.put(
  '/:id/daily-log/:date',
  requirePermission('site_logs:write'),
  asyncHandler(async (req, res) => {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.params.date);
    const body = z
      .object({
        dayStatus: z.nativeEnum(DayWorkStatus).optional(),
        workDescription: z.string().max(3000).optional(),
        notes: z.string().max(2000).optional(),
      })
      .parse(req.body);
    const log = await projectsService.upsertDailySiteLog(req.ctx!, paramStr(req.params.id), date, body);
    res.json(serializeJsonSafe({ log }));
  })
);
