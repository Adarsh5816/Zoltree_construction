import { AttendanceType, Prisma, WorkSegment } from '@prisma/client';
import {
  addDaysToDateStr,
  calculateWage,
  enumerateDateRange,
  getOrgDateString,
  getWeekBounds,
  hasPermission,
  parseDateStrToUtcMidnight,
  parseDecimalToScaledInt,
  parseMajorToMinor,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';
import { workersService } from '../workers/workers.service.js';

export interface AttendanceBatchItemInput {
  workerId: string;
  attendanceType: AttendanceType;
  workSegment?: WorkSegment;
  unitsMilli?: number;
  hoursWorked?: string | number;
  overtimeHours?: string | number;
  overtimeRateMajor?: string | number;
  allowanceMajor?: string | number;
  specialAdjustmentMajor?: string | number;
  notes?: string;
  isCrossProjectException?: boolean;
  exceptionReason?: string;
}

export interface PreviewAttendanceLine {
  workerId: string;
  workerCode: string;
  workerName: string;
  categoryName: string;
  attendanceType: AttendanceType;
  workSegment: WorkSegment;
  unitsMilli: number;
  dailyWageSnapshotMinor: bigint;
  overtimeRateSnapshotMinor: bigint;
  baseWageMinor: bigint;
  overtimeWageMinor: bigint;
  allowanceMinor: bigint;
  adjustmentMinor: bigint;
  totalWageMinor: bigint;
  existingSameProject: boolean;
  existingOtherProjectsUnitsMilli: number;
  crossProjectConflict: boolean;
  conflictProjects: Array<{ projectId: string; projectName: string; unitsMilli: number }>;
  canOverrideConflict: boolean;
}

export const attendanceService = {
  async getProjectCalendar(
    ctx: RequestContext,
    projectId: string,
    options: { view: 'weekly' | 'monthly'; referenceDate?: string }
  ) {
    assertProjectAccess(ctx, projectId);
    const todayStr = getOrgDateString(new Date(), ctx.timezone);
    const ref = options.referenceDate ?? todayStr;

    let from: string;
    let to: string;
    if (options.view === 'weekly') {
      const wb = getWeekBounds(ref);
      from = wb.start;
      to = wb.end;
    } else {
      const [y, m] = ref.split('-').map(Number);
      from = `${y}-${String(m).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      to = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }

    const fromDate = parseDateStrToUtcMidnight(from);
    const toDate = parseDateStrToUtcMidnight(to);

    const [siteLogs, attendance, groupLabour, purchases] = await Promise.all([
      prisma.dailySiteLog.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          logDate: { gte: fromDate, lte: toDate },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          attendanceDate: { gte: fromDate, lte: toDate },
          status: 'APPROVED',
        },
        include: { wageAccrual: true },
      }),
      prisma.groupLabourExpense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          expenseDate: { gte: fromDate, lte: toDate },
          status: 'APPROVED',
        },
      }),
      prisma.expense.findMany({
        where: {
          organizationId: ctx.organizationId!,
          projectId,
          purchaseDate: { gte: fromDate, lte: toDate },
          status: 'ACTIVE',
        },
      }),
    ]);

    const dates = enumerateDateRange(from, to);
    const days = dates.map((dateStr) => {
      const log = siteLogs.find((l) => l.logDate.toISOString().slice(0, 10) === dateStr);
      const dayAtt = attendance.filter(
        (a) => a.attendanceDate.toISOString().slice(0, 10) === dateStr && a.unitsMilli > 0
      );
      const dayGrp = groupLabour.filter((g) => g.expenseDate.toISOString().slice(0, 10) === dateStr);
      const dayExp = purchases.filter((e) => e.purchaseDate.toISOString().slice(0, 10) === dateStr);

      const distinctWorkers = new Set(dayAtt.map((a) => a.workerId)).size;
      const groupHeadcount = dayGrp.reduce((s, g) => s + g.headcount, 0);
      const indivLabourMinor = sumMinor(dayAtt.map((a) => a.wageAccrual?.totalWageMinor ?? 0n));
      const grpLabourMinor = sumMinor(dayGrp.map((g) => g.totalAmountMinor));
      const labourExpenseMinor = indivLabourMinor + grpLabourMinor;
      const purchaseExpenseMinor = sumMinor(dayExp.map((e) => e.totalAmountMinor));
      const totalDailyExpenseMinor = labourExpenseMinor + purchaseExpenseMinor;

      const dayStatus = log?.dayStatus ?? 'WORK_DAY';
      const hasAttendance = dayAtt.length > 0 || dayGrp.length > 0;
      const missingUpdate =
        dayStatus === 'WORK_DAY' && dateStr <= todayStr && !hasAttendance && !log?.workDescription;

      return {
        date: dateStr,
        dayStatus,
        workersPresent: distinctWorkers,
        groupHeadcount,
        individualLabourMinor: indivLabourMinor,
        groupLabourMinor: grpLabourMinor,
        labourExpenseMinor,
        purchaseExpenseMinor,
        totalDailyExpenseMinor,
        hasAttendance,
        hasPurchases: dayExp.length > 0,
        hasWorkLog: Boolean(log?.workDescription),
        missingUpdate,
      };
    });

    return { from, to, view: options.view, today: todayStr, days };
  },

  async getDailySiteRecord(ctx: RequestContext, projectId: string, dateStr: string) {
    assertProjectAccess(ctx, projectId);
    const targetDate = parseDateStrToUtcMidnight(dateStr);

    const [siteLog, attendance, groupLabour, purchases, workerPayments, vendorPayments, photos] =
      await Promise.all([
        prisma.dailySiteLog.findUnique({
          where: {
            organizationId_projectId_logDate: {
              organizationId: ctx.organizationId!,
              projectId,
              logDate: targetDate,
            },
          },
        }),
        prisma.attendanceRecord.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            attendanceDate: targetDate,
            status: { not: 'REVERSED' },
          },
          include: {
            worker: { include: { category: true } },
            wageAccrual: true,
          },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.groupLabourExpense.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            expenseDate: targetDate,
            status: 'APPROVED',
          },
          include: { category: true },
        }),
        prisma.expense.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            purchaseDate: targetDate,
            status: 'ACTIVE',
          },
          include: { vendor: true, items: true },
        }),
        prisma.workerPaymentAllocation.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            workerPayment: { paymentDate: targetDate, approvalStatus: 'APPROVED' },
          },
          include: {
            workerPayment: { include: { worker: { select: { id: true, fullName: true, workerCode: true } } } },
          },
        }),
        prisma.paymentAllocation.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            payment: { paymentDate: targetDate, status: 'CONFIRMED' },
          },
          include: { payment: { include: { vendor: true } } },
        }),
        prisma.attachment.findMany({
          where: {
            organizationId: ctx.organizationId!,
            projectId,
            entityType: 'SITE_PHOTO',
            entityId: dateStr,
          },
        }),
      ]);

    const totalIndividualLabourMinor = sumMinor(
      attendance.map((a) => a.wageAccrual?.totalWageMinor ?? 0n)
    );
    const totalGroupLabourMinor = sumMinor(groupLabour.map((g) => g.totalAmountMinor));
    const totalPurchasesMinor = sumMinor(purchases.map((p) => p.totalAmountMinor));

    return {
      date: dateStr,
      siteLog,
      attendance,
      groupLabour,
      purchases,
      workerPayments,
      vendorPayments,
      photos,
      totals: {
        workersPresent: new Set(attendance.filter((a) => a.unitsMilli > 0).map((a) => a.workerId)).size,
        groupHeadcount: groupLabour.reduce((s, g) => s + g.headcount, 0),
        totalIndividualLabourMinor,
        totalGroupLabourMinor,
        totalLabourCostMinor: totalIndividualLabourMinor + totalGroupLabourMinor,
        totalPurchasesMinor,
        totalDailyExpenseMinor: totalIndividualLabourMinor + totalGroupLabourMinor + totalPurchasesMinor,
      },
    };
  },

  async getPreviousDayTemplate(ctx: RequestContext, projectId: string, dateStr: string) {
    assertProjectAccess(ctx, projectId);
    const prevRecord = await prisma.attendanceRecord.findFirst({
      where: {
        organizationId: ctx.organizationId!,
        projectId,
        attendanceDate: { lt: parseDateStrToUtcMidnight(dateStr) },
        status: 'APPROVED',
      },
      orderBy: { attendanceDate: 'desc' },
      select: { attendanceDate: true },
    });

    if (!prevRecord) {
      return { sourceDate: addDaysToDateStr(dateStr, -1), entries: [] };
    }

    const entries = await prisma.attendanceRecord.findMany({
      where: {
        organizationId: ctx.organizationId!,
        projectId,
        attendanceDate: prevRecord.attendanceDate,
        status: 'APPROVED',
      },
      include: { worker: { include: { category: true } } },
    });

    return {
      sourceDate: prevRecord.attendanceDate.toISOString().slice(0, 10),
      entries: entries.map((e) => ({
        workerId: e.workerId,
        workerCode: e.worker.workerCode,
        workerName: e.worker.fullName,
        categoryName: e.worker.category.name,
        attendanceType: e.attendanceType,
        workSegment: e.workSegment,
        unitsMilli: e.unitsMilli,
        hoursWorkedCenti: e.hoursWorkedCenti,
        overtimeHoursCenti: e.overtimeHoursCenti,
      })),
    };
  },

  async previewBatch(
    ctx: RequestContext,
    projectId: string,
    attendanceDateStr: string,
    items: AttendanceBatchItemInput[]
  ): Promise<{
    lines: PreviewAttendanceLine[];
    totalWorkers: number;
    totalUnitsMilli: number;
    totalWagesMinor: bigint;
    hasBlockingErrors: boolean;
  }> {
    assertProjectAccess(ctx, projectId);
    if (items.length === 0) {
      throw new AppError(400, 'EMPTY_BATCH', 'Select at least one worker');
    }

    const targetDate = parseDateStrToUtcMidnight(attendanceDateStr);
    const workerIds = Array.from(new Set(items.map((i) => i.workerId)));

    const [workers, existingOnDate] = await Promise.all([
      prisma.worker.findMany({
        where: { organizationId: ctx.organizationId!, id: { in: workerIds } },
        include: { category: true },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: ctx.organizationId!,
          workerId: { in: workerIds },
          attendanceDate: targetDate,
          status: { not: 'REVERSED' },
        },
        include: { project: { select: { id: true, name: true } } },
      }),
    ]);

    const workerMap = new Map(workers.map((w) => [w.id, w]));
    const canOverride = hasPermission(ctx.orgRole, 'attendance:override_cross_project');
    const exp = ctx.minorUnitExponent;

    const lines: PreviewAttendanceLine[] = [];
    let hasBlockingErrors = false;

    for (const item of items) {
      const worker = workerMap.get(item.workerId);
      if (!worker) {
        throw new AppError(404, 'WORKER_NOT_FOUND', `Worker ${item.workerId} not found in organization`);
      }

      const workSegment: WorkSegment = item.workSegment ?? 'DEFAULT';
      const rate = await workersService.getEffectiveWageRateForDate(
        ctx.organizationId!,
        worker.id,
        attendanceDateStr
      );

      const otRateMinor =
        item.overtimeRateMajor !== undefined && item.overtimeRateMajor !== ''
          ? parseMajorToMinor(item.overtimeRateMajor, exp)
          : rate.overtimeHourlyRateMinor;

      const calc = calculateWage({
        attendanceType: item.attendanceType,
        dailyWageRateMinor: rate.dailyWageMinor,
        unitsMilli: item.unitsMilli,
        hoursWorkedCenti:
          item.hoursWorked !== undefined ? parseDecimalToScaledInt(item.hoursWorked, 2) : undefined,
        overtimeHoursCenti:
          item.overtimeHours !== undefined ? parseDecimalToScaledInt(item.overtimeHours, 2) : 0,
        overtimeHourlyRateMinor: otRateMinor,
        allowanceMinor: item.allowanceMajor ? parseMajorToMinor(item.allowanceMajor, exp) : 0n,
        specialAdjustmentMinor: item.specialAdjustmentMajor
          ? parseMajorToMinor(item.specialAdjustmentMajor, exp)
          : 0n,
      });

      const workerExisting = existingOnDate.filter((e) => e.workerId === worker.id);
      const existingSameProject = workerExisting.some(
        (e) => e.projectId === projectId && e.workSegment === workSegment
      );
      const otherEntries = workerExisting.filter((e) => e.projectId !== projectId);
      const existingOtherProjectsUnitsMilli = otherEntries.reduce((s, e) => s + e.unitsMilli, 0);
      const crossProjectConflict = existingOtherProjectsUnitsMilli + calc.unitsMilli > 1000;

      if (existingSameProject) hasBlockingErrors = true;
      if (crossProjectConflict && !(item.isCrossProjectException && canOverride && item.exceptionReason?.trim())) {
        hasBlockingErrors = true;
      }

      lines.push({
        workerId: worker.id,
        workerCode: worker.workerCode,
        workerName: worker.fullName,
        categoryName: worker.category.name,
        attendanceType: item.attendanceType,
        workSegment,
        unitsMilli: calc.unitsMilli,
        dailyWageSnapshotMinor: rate.dailyWageMinor,
        overtimeRateSnapshotMinor: otRateMinor,
        baseWageMinor: calc.baseWageMinor,
        overtimeWageMinor: calc.overtimeWageMinor,
        allowanceMinor: calc.allowanceMinor,
        adjustmentMinor: calc.adjustmentMinor,
        totalWageMinor: calc.totalWageMinor,
        existingSameProject,
        existingOtherProjectsUnitsMilli,
        crossProjectConflict,
        conflictProjects: otherEntries.map((e) => ({
          projectId: e.projectId,
          projectName: e.project.name,
          unitsMilli: e.unitsMilli,
        })),
        canOverrideConflict: canOverride,
      });
    }

    return {
      lines,
      totalWorkers: lines.filter((l) => l.unitsMilli > 0).length,
      totalUnitsMilli: lines.reduce((s, l) => s + l.unitsMilli, 0),
      totalWagesMinor: sumMinor(lines.map((l) => l.totalWageMinor)),
      hasBlockingErrors,
    };
  },

  async commitBatch(
    ctx: RequestContext,
    projectId: string,
    attendanceDateStr: string,
    items: AttendanceBatchItemInput[]
  ) {
    assertProjectAccess(ctx, projectId);
    if (items.length === 0) {
      throw new AppError(400, 'EMPTY_BATCH', 'Select at least one worker');
    }

    const targetDate = parseDateStrToUtcMidnight(attendanceDateStr);
    const workerIds = Array.from(new Set(items.map((i) => i.workerId))).sort();
    const canOverride = hasPermission(ctx.orgRole, 'attendance:override_cross_project');
    const exp = ctx.minorUnitExponent;

    return prisma.$transaction(async (tx) => {
      // Row-level lock on involved workers prevents concurrent cross-project or duplicate race conditions
      await tx.$queryRaw`SELECT id FROM workers WHERE "organizationId" = ${ctx.organizationId!} AND id = ANY(${workerIds}::text[]) FOR UPDATE`;

      const project = await tx.project.findFirst({
        where: { id: projectId, organizationId: ctx.organizationId! },
      });
      if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');

      // Ensure daily site log exists (marks day as updated)
      await tx.dailySiteLog.upsert({
        where: {
          organizationId_projectId_logDate: {
            organizationId: ctx.organizationId!,
            projectId,
            logDate: targetDate,
          },
        },
        update: { updatedById: ctx.userId },
        create: {
          organizationId: ctx.organizationId!,
          projectId,
          logDate: targetDate,
          dayStatus: 'WORK_DAY',
          createdById: ctx.userId,
          updatedById: ctx.userId,
        },
      });

      const createdRecords = [];

      for (const item of items) {
        const workSegment: WorkSegment = item.workSegment ?? 'DEFAULT';
        const activeKey = `${projectId}:${item.workerId}:${attendanceDateStr}:${workSegment}`;

        // Duplicate check inside locked tx
        const dup = await tx.attendanceRecord.findFirst({
          where: { organizationId: ctx.organizationId!, activeKey },
        });
        if (dup) {
          throw new AppError(
            409,
            'DUPLICATE_ATTENDANCE',
            `Duplicate attendance already exists for worker ${item.workerId} on ${attendanceDateStr} (${workSegment})`
          );
        }

        const rate = await workersService.getEffectiveWageRateForDate(
          ctx.organizationId!,
          item.workerId,
          attendanceDateStr,
          tx
        );
        const otRateMinor =
          item.overtimeRateMajor !== undefined && item.overtimeRateMajor !== ''
            ? parseMajorToMinor(item.overtimeRateMajor, exp)
            : rate.overtimeHourlyRateMinor;

        const hoursWorkedCenti =
          item.hoursWorked !== undefined ? parseDecimalToScaledInt(item.hoursWorked, 2) : undefined;
        const overtimeHoursCenti =
          item.overtimeHours !== undefined ? parseDecimalToScaledInt(item.overtimeHours, 2) : 0;

        const calc = calculateWage({
          attendanceType: item.attendanceType,
          dailyWageRateMinor: rate.dailyWageMinor,
          unitsMilli: item.unitsMilli,
          hoursWorkedCenti,
          overtimeHoursCenti,
          overtimeHourlyRateMinor: otRateMinor,
          allowanceMinor: item.allowanceMajor ? parseMajorToMinor(item.allowanceMajor, exp) : 0n,
          specialAdjustmentMinor: item.specialAdjustmentMajor
            ? parseMajorToMinor(item.specialAdjustmentMajor, exp)
            : 0n,
        });

        // Cross-project aggregate check across all projects for this worker on this date
        const existingOther = await tx.attendanceRecord.findMany({
          where: {
            organizationId: ctx.organizationId!,
            workerId: item.workerId,
            attendanceDate: targetDate,
            status: { not: 'REVERSED' },
          },
          select: { unitsMilli: true, projectId: true },
        });
        const totalDayUnits = existingOther.reduce((s, r) => s + r.unitsMilli, 0) + calc.unitsMilli;

        if (totalDayUnits > 1000) {
          if (!item.isCrossProjectException || !canOverride || !item.exceptionReason?.trim()) {
            throw new AppError(
              409,
              'CROSS_PROJECT_LIMIT_EXCEEDED',
              `Cross-project attendance exceeds 1.00 day (${(totalDayUnits / 1000).toFixed(2)}) for worker ${item.workerId}. Manager/Owner exception with justification required.`
            );
          }
        }

        const record = await tx.attendanceRecord.create({
          data: {
            organizationId: ctx.organizationId!,
            projectId,
            workerId: item.workerId,
            attendanceDate: targetDate,
            workSegment,
            activeKey,
            attendanceType: item.attendanceType,
            unitsMilli: calc.unitsMilli,
            hoursWorkedCenti: hoursWorkedCenti ?? null,
            wageRateSnapshotMinor: rate.dailyWageMinor,
            overtimeHoursCenti,
            overtimeRateSnapshotMinor: otRateMinor,
            allowanceMinor: calc.allowanceMinor,
            specialAdjustmentMinor: calc.adjustmentMinor,
            notes: item.notes?.trim() || null,
            status: 'APPROVED',
            isCrossProjectException: totalDayUnits > 1000,
            exceptionReason: totalDayUnits > 1000 ? item.exceptionReason?.trim() : null,
            sourceChannel: ctx.channel,
            createdById: ctx.userId,
            updatedById: ctx.userId,
          },
        });

        await tx.projectWorker.upsert({
          where: { projectId_workerId: { projectId, workerId: item.workerId } },
          update: { isActive: true, unassignedAt: null },
          create: {
            organizationId: ctx.organizationId!,
            projectId,
            workerId: item.workerId,
            isActive: true,
          },
        });

        const accrual = await tx.wageAccrual.create({
          data: {
            organizationId: ctx.organizationId!,
            attendanceRecordId: record.id,
            workerId: item.workerId,
            projectId,
            accrualDate: targetDate,
            baseWageMinor: calc.baseWageMinor,
            overtimeWageMinor: calc.overtimeWageMinor,
            allowanceMinor: calc.allowanceMinor,
            adjustmentMinor: calc.adjustmentMinor,
            totalWageMinor: calc.totalWageMinor,
            status: 'ACTIVE',
          },
        });

        await tx.attendanceApproval.create({
          data: {
            organizationId: ctx.organizationId!,
            attendanceRecordId: record.id,
            action: totalDayUnits > 1000 ? 'EXCEPTION_APPROVED' : 'APPROVED',
            actorUserId: ctx.userId,
            justification: totalDayUnits > 1000 ? item.exceptionReason?.trim() : null,
            newSnapshotJson: {
              unitsMilli: calc.unitsMilli,
              totalWageMinor: calc.totalWageMinor.toString(),
              rateSnapshotMinor: rate.dailyWageMinor.toString(),
            },
          },
        });

        createdRecords.push({ record, accrual });
      }

      const batchRef = `ATT-${attendanceDateStr.replace(/-/g, '')}-${createdRecords[0].record.id.slice(-6).toUpperCase()}`;
      await recordAuditLog(
        auditFromContext(ctx, 'ATTENDANCE_BATCH_COMMITTED', 'Project', projectId, {
          date: attendanceDateStr,
          count: createdRecords.length,
          batchRef,
        }),
        tx
      );

      return {
        referenceNo: batchRef,
        date: attendanceDateStr,
        projectId,
        count: createdRecords.length,
        totalWagesMinor: sumMinor(createdRecords.map((r) => r.accrual.totalWageMinor)),
        records: createdRecords,
      };
    });
  },

  async editUnpaidAttendance(
    ctx: RequestContext,
    recordId: string,
    patch: {
      attendanceType?: AttendanceType;
      unitsMilli?: number;
      hoursWorked?: string | number;
      overtimeHours?: string | number;
      allowanceMajor?: string | number;
      specialAdjustmentMajor?: string | number;
      notes?: string;
      justification: string;
    }
  ) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.attendanceRecord.findFirst({
        where: { id: recordId, organizationId: ctx.organizationId! },
        include: {
          wageAccrual: {
            include: {
              paymentAllocations: true,
              invoiceLinks: { where: { isActive: true } },
            },
          },
        },
      });
      if (!existing || existing.status === 'REVERSED') {
        throw new AppError(404, 'NOT_FOUND', 'Attendance record not found');
      }
      assertProjectAccess(ctx, existing.projectId);

      if ((existing.wageAccrual?.paymentAllocations.length ?? 0) > 0) {
        throw new AppError(
          409,
          'ATTENDANCE_SETTLED',
          'Cannot directly edit settled attendance. Record an authorized Worker Adjustment instead.'
        );
      }
      if ((existing.wageAccrual?.invoiceLinks.length ?? 0) > 0) {
        throw new AppError(
          409,
          'ATTENDANCE_BILLED',
          'Cannot edit attendance already linked to an invoice.'
        );
      }

      const exp = ctx.minorUnitExponent;
      const nextType = patch.attendanceType ?? existing.attendanceType;
      const nextHoursCenti =
        patch.hoursWorked !== undefined
          ? parseDecimalToScaledInt(patch.hoursWorked, 2)
          : existing.hoursWorkedCenti ?? undefined;
      const nextOtCenti =
        patch.overtimeHours !== undefined
          ? parseDecimalToScaledInt(patch.overtimeHours, 2)
          : existing.overtimeHoursCenti;
      const nextAllowance =
        patch.allowanceMajor !== undefined
          ? parseMajorToMinor(patch.allowanceMajor, exp)
          : existing.allowanceMinor;
      const nextAdjustment =
        patch.specialAdjustmentMajor !== undefined
          ? parseMajorToMinor(patch.specialAdjustmentMajor, exp)
          : existing.specialAdjustmentMinor;

      const calc = calculateWage({
        attendanceType: nextType,
        dailyWageRateMinor: existing.wageRateSnapshotMinor,
        unitsMilli: patch.unitsMilli ?? existing.unitsMilli,
        hoursWorkedCenti: nextHoursCenti,
        overtimeHoursCenti: nextOtCenti,
        overtimeHourlyRateMinor: existing.overtimeRateSnapshotMinor,
        allowanceMinor: nextAllowance,
        specialAdjustmentMinor: nextAdjustment,
      });

      const updated = await tx.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          attendanceType: nextType,
          unitsMilli: calc.unitsMilli,
          hoursWorkedCenti: nextHoursCenti ?? null,
          overtimeHoursCenti: nextOtCenti,
          allowanceMinor: calc.allowanceMinor,
          specialAdjustmentMinor: calc.adjustmentMinor,
          notes: patch.notes ?? existing.notes,
          updatedById: ctx.userId,
        },
      });

      const updatedAccrual = await tx.wageAccrual.update({
        where: { attendanceRecordId: existing.id },
        data: {
          baseWageMinor: calc.baseWageMinor,
          overtimeWageMinor: calc.overtimeWageMinor,
          allowanceMinor: calc.allowanceMinor,
          adjustmentMinor: calc.adjustmentMinor,
          totalWageMinor: calc.totalWageMinor,
        },
      });

      await tx.attendanceApproval.create({
        data: {
          organizationId: ctx.organizationId!,
          attendanceRecordId: existing.id,
          action: 'EDITED',
          actorUserId: ctx.userId,
          justification: patch.justification,
          previousSnapshotJson: {
            unitsMilli: existing.unitsMilli,
            totalWageMinor: existing.wageAccrual?.totalWageMinor.toString(),
          },
          newSnapshotJson: {
            unitsMilli: calc.unitsMilli,
            totalWageMinor: calc.totalWageMinor.toString(),
          },
        },
      });

      return { record: updated, accrual: updatedAccrual };
    });
  },

  async reverseAttendance(ctx: RequestContext, recordId: string, justification: string) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.attendanceRecord.findFirst({
        where: { id: recordId, organizationId: ctx.organizationId! },
        include: {
          wageAccrual: {
            include: {
              paymentAllocations: true,
              invoiceLinks: { where: { isActive: true } },
            },
          },
        },
      });
      if (!existing || existing.status === 'REVERSED') {
        throw new AppError(404, 'NOT_FOUND', 'Active attendance record not found');
      }
      assertProjectAccess(ctx, existing.projectId);

      if ((existing.wageAccrual?.paymentAllocations.length ?? 0) > 0) {
        throw new AppError(
          409,
          'ATTENDANCE_SETTLED',
          'Cannot reverse settled attendance directly. Use an authorized Worker Adjustment.'
        );
      }
      if ((existing.wageAccrual?.invoiceLinks.length ?? 0) > 0) {
        throw new AppError(409, 'ATTENDANCE_BILLED', 'Cannot reverse invoiced attendance.');
      }

      await tx.attendanceRecord.update({
        where: { id: existing.id },
        data: { status: 'REVERSED', activeKey: null, updatedById: ctx.userId },
      });

      if (existing.wageAccrual) {
        await tx.wageAccrual.update({
          where: { id: existing.wageAccrual.id },
          data: { status: 'REVERSED' },
        });
      }

      await tx.attendanceApproval.create({
        data: {
          organizationId: ctx.organizationId!,
          attendanceRecordId: existing.id,
          action: 'REVERSED',
          actorUserId: ctx.userId,
          justification,
        },
      });

      await recordAuditLog(
        auditFromContext(ctx, 'ATTENDANCE_REVERSED', 'AttendanceRecord', existing.id, {
          justification,
        }),
        tx
      );
      return { ok: true };
    });
  },

  async createGroupLabourExpense(
    ctx: RequestContext,
    projectId: string,
    input: {
      expenseDate: string;
      categoryId: string;
      subcontractor?: string;
      headcount: number;
      ratePerHeadMajor?: string | number;
      totalAmountMajor?: string | number;
      notes?: string;
    }
  ) {
    assertProjectAccess(ctx, projectId);
    const exp = ctx.minorUnitExponent;
    const ratePerHeadMinor =
      input.ratePerHeadMajor !== undefined && input.ratePerHeadMajor !== ''
        ? parseMajorToMinor(input.ratePerHeadMajor, exp)
        : null;
    const totalAmountMinor =
      input.totalAmountMajor !== undefined && input.totalAmountMajor !== ''
        ? parseMajorToMinor(input.totalAmountMajor, exp)
        : ratePerHeadMinor !== null
          ? ratePerHeadMinor * BigInt(input.headcount)
          : 0n;

    if (totalAmountMinor <= 0n) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Group labour total must be positive');
    }

    const entry = await prisma.groupLabourExpense.create({
      data: {
        organizationId: ctx.organizationId!,
        projectId,
        expenseDate: parseDateStrToUtcMidnight(input.expenseDate),
        categoryId: input.categoryId,
        subcontractor: input.subcontractor?.trim() || null,
        headcount: input.headcount,
        ratePerHeadMinor,
        totalAmountMinor,
        notes: input.notes?.trim() || null,
        sourceChannel: ctx.channel,
        createdById: ctx.userId,
      },
      include: { category: true },
    });

    await recordAuditLog(
      auditFromContext(ctx, 'GROUP_LABOUR_CREATED', 'GroupLabourExpense', entry.id, {
        projectId,
        headcount: input.headcount,
        totalAmountMinor,
      })
    );
    return entry;
  },
};
