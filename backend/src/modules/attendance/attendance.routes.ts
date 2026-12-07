import { Router } from 'express';
import { z } from 'zod';
import { AttendanceType, WorkSegment } from '@prisma/client';
import { serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { attendanceService } from './attendance.service.js';

export const attendanceRouter = Router();
attendanceRouter.use(authenticate, requireOrg);

const batchItemSchema = z.object({
  workerId: z.string().min(1),
  attendanceType: z.nativeEnum(AttendanceType),
  workSegment: z.nativeEnum(WorkSegment).optional(),
  unitsMilli: z.number().int().min(0).max(3000).optional(),
  hoursWorked: z.union([z.string(), z.number()]).optional(),
  overtimeHours: z.union([z.string(), z.number()]).optional(),
  overtimeRateMajor: z.union([z.string(), z.number()]).optional(),
  allowanceMajor: z.union([z.string(), z.number()]).optional(),
  specialAdjustmentMajor: z.union([z.string(), z.number()]).optional(),
  notes: z.string().max(500).optional(),
  isCrossProjectException: z.boolean().optional(),
  exceptionReason: z.string().max(500).optional(),
});

const batchSchema = z.object({
  attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(batchItemSchema).min(1),
});

attendanceRouter.get(
  '/projects/:projectId/calendar',
  asyncHandler(async (req, res) => {
    const view = req.query.view === 'monthly' ? 'monthly' : 'weekly';
    const referenceDate =
      typeof req.query.referenceDate === 'string' ? req.query.referenceDate : undefined;
    const calendar = await attendanceService.getProjectCalendar(req.ctx!, paramStr(req.params.projectId), {
      view,
      referenceDate,
    });
    res.json(serializeJsonSafe(calendar));
  })
);

attendanceRouter.get(
  '/projects/:projectId/daily-log/:date',
  asyncHandler(async (req, res) => {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.params.date);
    const data = await attendanceService.getDailySiteRecord(req.ctx!, paramStr(req.params.projectId), date);
    res.json(serializeJsonSafe(data));
  })
);

attendanceRouter.get(
  '/projects/:projectId/attendance/previous-day',
  requirePermission('attendance:mark'),
  asyncHandler(async (req, res) => {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
    const data = await attendanceService.getPreviousDayTemplate(req.ctx!, paramStr(req.params.projectId), date);
    res.json(serializeJsonSafe(data));
  })
);

attendanceRouter.post(
  '/projects/:projectId/attendance/preview',
  requirePermission('attendance:mark'),
  asyncHandler(async (req, res) => {
    const body = batchSchema.parse(req.body);
    const preview = await attendanceService.previewBatch(
      req.ctx!,
      paramStr(req.params.projectId),
      body.attendanceDate,
      body.items
    );
    res.json(serializeJsonSafe(preview));
  })
);

attendanceRouter.post(
  '/projects/:projectId/attendance/batch',
  requirePermission('attendance:mark'),
  asyncHandler(async (req, res) => {
    const body = batchSchema.parse(req.body);
    const result = await attendanceService.commitBatch(
      req.ctx!,
      paramStr(req.params.projectId),
      body.attendanceDate,
      body.items
    );
    res.status(201).json(serializeJsonSafe(result));
  })
);

attendanceRouter.patch(
  '/attendance/:recordId',
  requirePermission('attendance:edit_unpaid'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attendanceType: z.nativeEnum(AttendanceType).optional(),
        unitsMilli: z.number().int().min(0).max(3000).optional(),
        hoursWorked: z.union([z.string(), z.number()]).optional(),
        overtimeHours: z.union([z.string(), z.number()]).optional(),
        allowanceMajor: z.union([z.string(), z.number()]).optional(),
        specialAdjustmentMajor: z.union([z.string(), z.number()]).optional(),
        notes: z.string().max(500).optional(),
        justification: z.string().min(3).max(500),
      })
      .parse(req.body);

    const updated = await attendanceService.editUnpaidAttendance(req.ctx!, paramStr(req.params.recordId), body);
    res.json(serializeJsonSafe(updated));
  })
);

attendanceRouter.post(
  '/attendance/:recordId/reverse',
  requirePermission('attendance:reverse'),
  asyncHandler(async (req, res) => {
    const { justification } = z.object({ justification: z.string().min(3).max(500) }).parse(req.body);
    const resObj = await attendanceService.reverseAttendance(req.ctx!, paramStr(req.params.recordId), justification);
    res.json(serializeJsonSafe(resObj));
  })
);

attendanceRouter.post(
  '/projects/:projectId/group-labour',
  requirePermission('group_labour:create'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        categoryId: z.string().min(1),
        subcontractor: z.string().max(120).optional(),
        headcount: z.coerce.number().int().positive(),
        ratePerHeadMajor: z.union([z.string(), z.number()]).optional(),
        totalAmountMajor: z.union([z.string(), z.number()]).optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);

    const entry = await attendanceService.createGroupLabourExpense(req.ctx!, paramStr(req.params.projectId), body);
    res.status(201).json(serializeJsonSafe({ groupLabour: entry }));
  })
);
