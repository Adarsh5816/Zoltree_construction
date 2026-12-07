import { Router } from 'express';
import { z } from 'zod';
import { EmploymentStatus } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { AppError, asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { encryptSensitive } from '../../infrastructure/crypto.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { workersService } from './workers.service.js';
import { reportsService } from '../reports/reports.service.js';

export const workersRouter = Router();
workersRouter.use(authenticate, requireOrg);

const createWorkerSchema = z.object({
  fullName: z.string().min(2).max(120),
  categoryId: z.string().min(1),
  mobileNumber: z.string().max(20).optional(),
  dailyWageMajor: z.union([z.string(), z.number()]),
  overtimeHourlyRateMajor: z.union([z.string(), z.number()]).optional(),
  address: z.string().max(500).optional(),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  employmentStatus: z.nativeEnum(EmploymentStatus).optional(),
  assignedProjectIds: z.array(z.string()).optional(),
  bankAccountName: z.string().max(120).optional(),
  bankAccountNo: z.string().max(40).optional(),
  bankIfsc: z.string().max(20).optional(),
  bankName: z.string().max(100).optional(),
  upiId: z.string().max(100).optional(),
  openingWageBalanceMajor: z.union([z.string(), z.number()]).optional(),
  openingAdvanceBalanceMajor: z.union([z.string(), z.number()]).optional(),
  notes: z.string().max(1000).optional(),
});

workersRouter.get(
  '/',
  requirePermission('workers:read'),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const status =
      typeof req.query.status === 'string' ? (req.query.status as EmploymentStatus) : undefined;
    const balanceFilter =
      typeof req.query.balanceFilter === 'string'
        ? (req.query.balanceFilter as 'ALL' | 'PENDING' | 'SETTLED' | 'ADVANCE')
        : undefined;

    const workers = await workersService.listWorkers(req.ctx!, {
      search,
      categoryId,
      projectId,
      status,
      balanceFilter,
    });
    res.json(serializeJsonSafe({ workers }));
  })
);

workersRouter.post(
  '/',
  requirePermission('workers:create'),
  asyncHandler(async (req, res) => {
    const body = createWorkerSchema.parse(req.body);
    const worker = await workersService.createWorker(req.ctx!, body);
    res.status(201).json(serializeJsonSafe({ worker }));
  })
);

workersRouter.get(
  '/:id',
  requirePermission('workers:read'),
  asyncHandler(async (req, res) => {
    const profile = await workersService.getWorkerProfile(req.ctx!, paramStr(req.params.id));
    res.json(serializeJsonSafe(profile));
  })
);

workersRouter.patch(
  '/:id',
  requirePermission('workers:edit'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fullName: z.string().min(2).max(120).optional(),
        categoryId: z.string().optional(),
        mobileNumber: z.string().max(20).nullable().optional(),
        address: z.string().max(500).nullable().optional(),
        employmentStatus: z.nativeEnum(EmploymentStatus).optional(),
        bankAccountName: z.string().max(120).nullable().optional(),
        bankAccountNo: z.string().max(40).nullable().optional(),
        bankIfsc: z.string().max(20).nullable().optional(),
        bankName: z.string().max(100).nullable().optional(),
        upiId: z.string().max(100).nullable().optional(),
        notes: z.string().max(1000).nullable().optional(),
        assignedProjectIds: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const existing = await prisma.worker.findFirst({
      where: { id: paramStr(req.params.id), organizationId: req.ctx!.organizationId! },
    });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

    const updated = await prisma.worker.update({
      where: { id: existing.id },
      data: {
        fullName: body.fullName?.trim(),
        categoryId: body.categoryId,
        mobileNumber: body.mobileNumber,
        address: body.address,
        employmentStatus: body.employmentStatus,
        ...(body.bankAccountName !== undefined
          ? { bankAccountNameEnc: body.bankAccountName ? encryptSensitive(body.bankAccountName) : null }
          : {}),
        ...(body.bankAccountNo !== undefined
          ? { bankAccountNoEnc: body.bankAccountNo ? encryptSensitive(body.bankAccountNo) : null }
          : {}),
        ...(body.bankIfsc !== undefined
          ? { bankIfscEnc: body.bankIfsc ? encryptSensitive(body.bankIfsc) : null }
          : {}),
        ...(body.bankName !== undefined
          ? { bankNameEnc: body.bankName ? encryptSensitive(body.bankName) : null }
          : {}),
        ...(body.upiId !== undefined
          ? { upiIdEnc: body.upiId ? encryptSensitive(body.upiId) : null }
          : {}),
        notes: body.notes,
      },
    });
    if (body.assignedProjectIds) {
      await workersService.assignProjects(req.ctx!, existing.id, body.assignedProjectIds);
    }
    await recordAuditLog(
      auditFromContext(req.ctx!, 'WORKER_UPDATED', 'Worker', existing.id, {
        fields: Object.keys(body),
      })
    );
    res.json(serializeJsonSafe({ worker: updated }));
  })
);

workersRouter.post(
  '/:id/wage-rates',
  requirePermission('workers:manage_rates'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        dailyWageMajor: z.union([z.string(), z.number()]),
        overtimeHourlyRateMajor: z.union([z.string(), z.number()]).optional(),
        effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);
    const rate = await workersService.addWageRate(req.ctx!, paramStr(req.params.id), body);
    res.status(201).json(serializeJsonSafe({ rate }));
  })
);

workersRouter.post(
  '/:id/adjustments',
  requirePermission('workers:adjust_balance'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        projectId: z.string().optional(),
        adjustmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        signedAmountMajor: z.union([z.string(), z.number()]),
        reason: z.string().min(3).max(500),
        relatedAttendanceId: z.string().optional(),
      })
      .parse(req.body);
    const adjustment = await workersService.addAdjustment(req.ctx!, paramStr(req.params.id), body);
    res.status(201).json(serializeJsonSafe({ adjustment }));
  })
);

workersRouter.get(
  '/:id/statement',
  requirePermission('reports:export'),
  asyncHandler(async (req, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'pdf';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const result = await reportsService.generateReport(req.ctx!, 'worker-statement', format, {
      workerId: paramStr(req.params.id),
      from,
      to,
    });
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.send(result.buffer);
  })
);
