import { EmploymentStatus, Prisma } from '@prisma/client';
import {
  getOrgDateString,
  hasPermission,
  parseDateStrToUtcMidnight,
  parseMajorToMinor,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { decryptSensitive, encryptSensitive, maskSensitiveTail } from '../../infrastructure/crypto.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';

export interface CreateWorkerInput {
  fullName: string;
  categoryId: string;
  mobileNumber?: string;
  dailyWageMajor: string | number;
  overtimeHourlyRateMajor?: string | number;
  address?: string;
  joiningDate?: string;
  employmentStatus?: EmploymentStatus;
  assignedProjectIds?: string[];
  bankAccountName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankName?: string;
  upiId?: string;
  openingWageBalanceMajor?: string | number;
  openingAdvanceBalanceMajor?: string | number;
  notes?: string;
}

export interface WorkerBalanceSummary {
  openingPayableMinor: bigint;
  totalEarnedWagesMinor: bigint;
  totalOvertimeWagesMinor: bigint;
  totalAdjustmentsMinor: bigint;
  totalWagePaymentsMinor: bigint;
  outstandingWagesMinor: bigint;
  openingAdvanceMinor: bigint;
  advancesPaidMinor: bigint;
  advancesRecoveredMinor: bigint;
  outstandingAdvanceMinor: bigint;
  distinctWorkingDates: number;
  totalUnitsMilli: number;
  totalHoursCenti: number;
}

export const workersService = {
  /**
   * Computes authoritative worker balance summary directly from ledger records as of optional date `asOfDateStr`.
   */
  async computeWorkerBalances(
    organizationId: string,
    workerIds: string[],
    asOfDateStr?: string
  ): Promise<Map<string, WorkerBalanceSummary>> {
    const map = new Map<string, WorkerBalanceSummary>();
    if (workerIds.length === 0) return map;

    const dateFilter = asOfDateStr ? { lte: parseDateStrToUtcMidnight(asOfDateStr) } : undefined;

    const [openings, accruals, adjustments, payments, attendanceAgg] = await Promise.all([
      prisma.workerOpeningBalance.findMany({
        where: {
          organizationId,
          workerId: { in: workerIds },
          ...(dateFilter ? { asOfDate: dateFilter } : {}),
        },
      }),
      prisma.wageAccrual.findMany({
        where: {
          organizationId,
          workerId: { in: workerIds },
          status: 'ACTIVE',
          ...(dateFilter ? { accrualDate: dateFilter } : {}),
        },
        select: {
          workerId: true,
          accrualDate: true,
          totalWageMinor: true,
          overtimeWageMinor: true,
        },
      }),
      prisma.workerAdjustment.findMany({
        where: {
          organizationId,
          workerId: { in: workerIds },
          status: 'APPROVED',
          ...(dateFilter ? { adjustmentDate: dateFilter } : {}),
        },
        select: { workerId: true, signedAmountMinor: true },
      }),
      prisma.workerPayment.findMany({
        where: {
          organizationId,
          workerId: { in: workerIds },
          approvalStatus: 'APPROVED',
          ...(dateFilter ? { paymentDate: dateFilter } : {}),
        },
        select: { workerId: true, paymentType: true, amountMinor: true },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId,
          workerId: { in: workerIds },
          status: 'APPROVED',
          unitsMilli: { gt: 0 },
          ...(dateFilter ? { attendanceDate: dateFilter } : {}),
        },
        select: {
          workerId: true,
          attendanceDate: true,
          unitsMilli: true,
          hoursWorkedCenti: true,
          overtimeHoursCenti: true,
        },
      }),
    ]);

    for (const id of workerIds) {
      map.set(id, {
        openingPayableMinor: 0n,
        totalEarnedWagesMinor: 0n,
        totalOvertimeWagesMinor: 0n,
        totalAdjustmentsMinor: 0n,
        totalWagePaymentsMinor: 0n,
        outstandingWagesMinor: 0n,
        openingAdvanceMinor: 0n,
        advancesPaidMinor: 0n,
        advancesRecoveredMinor: 0n,
        outstandingAdvanceMinor: 0n,
        distinctWorkingDates: 0,
        totalUnitsMilli: 0,
        totalHoursCenti: 0,
      });
    }

    for (const o of openings) {
      const s = map.get(o.workerId)!;
      s.openingPayableMinor += o.payableAmountMinor;
      s.openingAdvanceMinor += o.advanceBalanceMinor;
    }

    for (const a of accruals) {
      const s = map.get(a.workerId)!;
      s.totalEarnedWagesMinor += a.totalWageMinor;
      s.totalOvertimeWagesMinor += a.overtimeWageMinor;
    }

    for (const adj of adjustments) {
      const s = map.get(adj.workerId)!;
      s.totalAdjustmentsMinor += adj.signedAmountMinor;
    }

    for (const p of payments) {
      const s = map.get(p.workerId)!;
      if (p.paymentType === 'WAGE_SETTLEMENT') {
        s.totalWagePaymentsMinor += p.amountMinor;
      } else if (p.paymentType === 'ADVANCE') {
        s.advancesPaidMinor += p.amountMinor;
      } else if (p.paymentType === 'ADVANCE_RECOVERY') {
        s.advancesRecoveredMinor += p.amountMinor;
      } else if (p.paymentType === 'REFUND_REVERSAL') {
        s.totalWagePaymentsMinor -= p.amountMinor;
      }
    }

    const distinctDatesByWorker = new Map<string, Set<string>>();
    for (const att of attendanceAgg) {
      const s = map.get(att.workerId)!;
      s.totalUnitsMilli += att.unitsMilli;
      s.totalHoursCenti += (att.hoursWorkedCenti ?? 0) + att.overtimeHoursCenti;
      let set = distinctDatesByWorker.get(att.workerId);
      if (!set) {
        set = new Set<string>();
        distinctDatesByWorker.set(att.workerId, set);
      }
      set.add(att.attendanceDate.toISOString().slice(0, 10));
    }

    for (const [id, s] of map.entries()) {
      s.distinctWorkingDates = distinctDatesByWorker.get(id)?.size ?? 0;
      s.outstandingWagesMinor =
        s.openingPayableMinor +
        s.totalEarnedWagesMinor +
        s.totalAdjustmentsMinor -
        s.totalWagePaymentsMinor;
      s.outstandingAdvanceMinor =
        s.openingAdvanceMinor + s.advancesPaidMinor - s.advancesRecoveredMinor;
    }

    return map;
  },

  async listWorkers(
    ctx: RequestContext,
    filters?: {
      search?: string;
      categoryId?: string;
      projectId?: string;
      status?: EmploymentStatus;
      balanceFilter?: 'ALL' | 'PENDING' | 'SETTLED' | 'ADVANCE';
    }
  ) {
    if (filters?.projectId) {
      assertProjectAccess(ctx, filters.projectId);
    }

    const workers = await prisma.worker.findMany({
      where: {
        organizationId: ctx.organizationId!,
        ...(filters?.categoryId ? { categoryId: filters.categoryId } : {}),
        ...(filters?.status ? { employmentStatus: filters.status } : {}),
        ...(filters?.projectId
          ? { projectAssignments: { some: { projectId: filters.projectId, isActive: true } } }
          : {}),
        ...(filters?.search
          ? {
              OR: [
                { fullName: { contains: filters.search, mode: 'insensitive' } },
                { workerCode: { contains: filters.search, mode: 'insensitive' } },
                { mobileNumber: { contains: filters.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        category: { select: { id: true, name: true } },
        projectAssignments: {
          where: { isActive: true },
          include: { project: { select: { id: true, name: true, referenceNo: true } } },
        },
      },
      orderBy: { workerCode: 'asc' },
    });

    const balances = await this.computeWorkerBalances(
      ctx.organizationId!,
      workers.map((w) => w.id)
    );

    const enriched = workers.map((w) => {
      const bal = balances.get(w.id)!;
      return {
        id: w.id,
        workerCode: w.workerCode,
        fullName: w.fullName,
        category: w.category,
        mobileNumber: w.mobileNumber,
        dailyWageMinor: w.dailyWageMinor,
        overtimeHourlyRateMinor: w.overtimeHourlyRateMinor,
        joiningDate: w.joiningDate,
        employmentStatus: w.employmentStatus,
        assignedProjects: w.projectAssignments.map((pa) => pa.project),
        balances: bal,
      };
    });

    if (filters?.balanceFilter === 'PENDING') {
      return enriched.filter((w) => w.balances.outstandingWagesMinor > 0n);
    }
    if (filters?.balanceFilter === 'SETTLED') {
      return enriched.filter((w) => w.balances.outstandingWagesMinor <= 0n);
    }
    if (filters?.balanceFilter === 'ADVANCE') {
      return enriched.filter((w) => w.balances.outstandingAdvanceMinor > 0n);
    }
    return enriched;
  },

  async createWorker(ctx: RequestContext, input: CreateWorkerInput) {
    const exp = ctx.minorUnitExponent;
    const dailyWageMinor = parseMajorToMinor(input.dailyWageMajor, exp);
    const overtimeHourlyRateMinor =
      input.overtimeHourlyRateMajor !== undefined && input.overtimeHourlyRateMajor !== ''
        ? parseMajorToMinor(input.overtimeHourlyRateMajor, exp)
        : null;
    const joiningDateStr = input.joiningDate ?? getOrgDateString(new Date(), ctx.timezone);
    const joiningDate = parseDateStrToUtcMidnight(joiningDateStr);

    return prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { workerNextSeq: { increment: 1 } },
        select: { workerNextSeq: true },
      });
      const seqNum = org.workerNextSeq - 1;
      const workerCode = `WRK-${String(seqNum).padStart(4, '0')}`;

      const category = await tx.workerCategory.findFirst({
        where: { id: input.categoryId, organizationId: ctx.organizationId! },
      });
      if (!category) {
        throw new AppError(400, 'INVALID_CATEGORY', 'Worker category does not belong to this organization');
      }

      const worker = await tx.worker.create({
        data: {
          organizationId: ctx.organizationId!,
          workerCode,
          fullName: input.fullName.trim(),
          categoryId: category.id,
          mobileNumber: input.mobileNumber?.trim() || null,
          dailyWageMinor,
          overtimeHourlyRateMinor,
          address: input.address?.trim() || null,
          joiningDate,
          employmentStatus: input.employmentStatus ?? 'ACTIVE',
          bankAccountNameEnc: encryptSensitive(input.bankAccountName),
          bankAccountNoEnc: encryptSensitive(input.bankAccountNo),
          bankIfscEnc: encryptSensitive(input.bankIfsc),
          bankNameEnc: encryptSensitive(input.bankName),
          upiIdEnc: encryptSensitive(input.upiId),
          notes: input.notes?.trim() || null,
          createdById: ctx.userId,
        },
        include: { category: true },
      });

      await tx.workerWageRate.create({
        data: {
          organizationId: ctx.organizationId!,
          workerId: worker.id,
          dailyWageMinor,
          overtimeHourlyRateMinor,
          effectiveFrom: joiningDate,
          reason: 'Initial joining wage rate',
          createdById: ctx.userId,
        },
      });

      if (input.assignedProjectIds?.length) {
        const projects = await tx.project.findMany({
          where: { organizationId: ctx.organizationId!, id: { in: input.assignedProjectIds } },
          select: { id: true },
        });
        for (const p of projects) {
          assertProjectAccess(ctx, p.id);
          await tx.projectWorker.create({
            data: {
              organizationId: ctx.organizationId!,
              projectId: p.id,
              workerId: worker.id,
            },
          });
        }
      }

      const openingPayable = input.openingWageBalanceMajor
        ? parseMajorToMinor(input.openingWageBalanceMajor, exp)
        : 0n;
      const openingAdv = input.openingAdvanceBalanceMajor
        ? parseMajorToMinor(input.openingAdvanceBalanceMajor, exp)
        : 0n;

      if (openingPayable !== 0n || openingAdv !== 0n) {
        await tx.workerOpeningBalance.create({
          data: {
            organizationId: ctx.organizationId!,
            workerId: worker.id,
            asOfDate: joiningDate,
            payableAmountMinor: openingPayable,
            advanceBalanceMinor: openingAdv,
            notes: 'Opening balance at registration',
            createdById: ctx.userId,
          },
        });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'WORKER_CREATED', 'Worker', worker.id, {
          workerCode,
          fullName: worker.fullName,
        }),
        tx
      );

      return worker;
    });
  },

  async getWorkerProfile(ctx: RequestContext, workerId: string) {
    const worker = await prisma.worker.findFirst({
      where: { id: workerId, organizationId: ctx.organizationId! },
      include: {
        category: true,
        projectAssignments: {
          where: { isActive: true },
          include: { project: { select: { id: true, name: true, referenceNo: true, status: true } } },
        },
        wageRates: { orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }] },
        openingBalances: { orderBy: { asOfDate: 'asc' } },
        adjustments: {
          include: { project: { select: { id: true, name: true } } },
          orderBy: { adjustmentDate: 'desc' },
        },
      },
    });
    if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

    const [balancesMap, attendance, accruals, payments] = await Promise.all([
      this.computeWorkerBalances(ctx.organizationId!, [worker.id]),
      prisma.attendanceRecord.findMany({
        where: { organizationId: ctx.organizationId!, workerId: worker.id, status: { not: 'REVERSED' } },
        include: {
          project: { select: { id: true, name: true, referenceNo: true } },
          wageAccrual: true,
        },
        orderBy: [{ attendanceDate: 'desc' }, { createdAt: 'desc' }],
        take: 120,
      }),
      prisma.wageAccrual.findMany({
        where: { organizationId: ctx.organizationId!, workerId: worker.id, status: 'ACTIVE' },
        include: {
          project: { select: { id: true, name: true, referenceNo: true } },
          paymentAllocations: { select: { allocatedAmountMinor: true } },
        },
      }),
      prisma.workerPayment.findMany({
        where: { organizationId: ctx.organizationId!, workerId: worker.id },
        include: {
          allocations: {
            include: { project: { select: { id: true, name: true, referenceNo: true } } },
          },
        },
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    // Project-wise breakdown
    const projectMap = new Map<
      string,
      {
        projectId: string;
        projectName: string;
        referenceNo: string;
        earnedMinor: bigint;
        settledMinor: bigint;
        outstandingMinor: bigint;
      }
    >();

    for (const acc of accruals) {
      const settled = sumMinor(acc.paymentAllocations.map((a) => a.allocatedAmountMinor));
      let entry = projectMap.get(acc.projectId);
      if (!entry) {
        entry = {
          projectId: acc.projectId,
          projectName: acc.project.name,
          referenceNo: acc.project.referenceNo,
          earnedMinor: 0n,
          settledMinor: 0n,
          outstandingMinor: 0n,
        };
        projectMap.set(acc.projectId, entry);
      }
      entry.earnedMinor += acc.totalWageMinor;
      entry.settledMinor += settled;
      entry.outstandingMinor += acc.totalWageMinor - settled;
    }

    const canSeeBank = hasPermission(ctx.orgRole, 'workers:read_sensitive_bank');
    const rawAccNo = decryptSensitive(worker.bankAccountNoEnc);
    const rawUpi = decryptSensitive(worker.upiIdEnc);

    const bankDetails = canSeeBank
      ? {
          bankAccountName: decryptSensitive(worker.bankAccountNameEnc),
          bankAccountNo: rawAccNo,
          bankIfsc: decryptSensitive(worker.bankIfscEnc),
          bankName: decryptSensitive(worker.bankNameEnc),
          upiId: rawUpi,
        }
      : {
          bankAccountNoMasked: maskSensitiveTail(rawAccNo, 4),
          upiIdMasked: maskSensitiveTail(rawUpi, 4),
        };

    return {
      worker: {
        id: worker.id,
        workerCode: worker.workerCode,
        fullName: worker.fullName,
        category: worker.category,
        mobileNumber: worker.mobileNumber,
        dailyWageMinor: worker.dailyWageMinor,
        overtimeHourlyRateMinor: worker.overtimeHourlyRateMinor,
        address: worker.address,
        joiningDate: worker.joiningDate,
        employmentStatus: worker.employmentStatus,
        notes: worker.notes,
        assignedProjects: worker.projectAssignments.map((pa) => pa.project),
        bankDetails,
      },
      balances: balancesMap.get(worker.id)!,
      projectBreakdown: Array.from(projectMap.values()),
      attendanceHistory: attendance,
      paymentHistory: payments,
      wageRateHistory: worker.wageRates,
      openingBalances: worker.openingBalances,
      adjustments: worker.adjustments,
    };
  },

  /**
   * Resolves effective daily and overtime wage rates for a given calendar date without ever mutating historical records.
   */
  async getEffectiveWageRateForDate(
    organizationId: string,
    workerId: string,
    targetDateStr: string,
    tx?: Prisma.TransactionClient
  ): Promise<{ dailyWageMinor: bigint; overtimeHourlyRateMinor: bigint }> {
    const db = tx ?? prisma;
    const targetDate = parseDateStrToUtcMidnight(targetDateStr);
    const rate = await db.workerWageRate.findFirst({
      where: {
        organizationId,
        workerId,
        effectiveFrom: { lte: targetDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: targetDate } }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    if (rate) {
      return {
        dailyWageMinor: rate.dailyWageMinor,
        overtimeHourlyRateMinor: rate.overtimeHourlyRateMinor ?? 0n,
      };
    }
    const worker = await db.worker.findFirst({
      where: { id: workerId, organizationId },
      select: { dailyWageMinor: true, overtimeHourlyRateMinor: true },
    });
    if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');
    return {
      dailyWageMinor: worker.dailyWageMinor,
      overtimeHourlyRateMinor: worker.overtimeHourlyRateMinor ?? 0n,
    };
  },

  async addWageRate(
    ctx: RequestContext,
    workerId: string,
    input: {
      dailyWageMajor: string | number;
      overtimeHourlyRateMajor?: string | number;
      effectiveFrom: string;
      reason?: string;
    }
  ) {
    const exp = ctx.minorUnitExponent;
    const dailyWageMinor = parseMajorToMinor(input.dailyWageMajor, exp);
    const overtimeHourlyRateMinor =
      input.overtimeHourlyRateMajor !== undefined && input.overtimeHourlyRateMajor !== ''
        ? parseMajorToMinor(input.overtimeHourlyRateMajor, exp)
        : null;
    const effectiveFrom = parseDateStrToUtcMidnight(input.effectiveFrom);
    const todayStr = getOrgDateString(new Date(), ctx.timezone);

    return prisma.$transaction(async (tx) => {
      const worker = await tx.worker.findFirst({
        where: { id: workerId, organizationId: ctx.organizationId! },
      });
      if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

      const rate = await tx.workerWageRate.create({
        data: {
          organizationId: ctx.organizationId!,
          workerId,
          dailyWageMinor,
          overtimeHourlyRateMinor,
          effectiveFrom,
          reason: input.reason ?? 'Wage rate revision',
          createdById: ctx.userId,
        },
      });

      // Update current master cache only if effectiveFrom <= today (never modifies past attendance_records or wage_accruals!)
      if (input.effectiveFrom <= todayStr) {
        await tx.worker.update({
          where: { id: workerId },
          data: { dailyWageMinor, overtimeHourlyRateMinor },
        });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'WORKER_WAGE_RATE_UPDATED', 'Worker', workerId, {
          effectiveFrom: input.effectiveFrom,
          dailyWageMinor,
        }),
        tx
      );
      return rate;
    });
  },

  async addAdjustment(
    ctx: RequestContext,
    workerId: string,
    input: {
      projectId?: string;
      adjustmentDate: string;
      signedAmountMajor: string | number;
      reason: string;
      relatedAttendanceId?: string;
    }
  ) {
    const signedAmountMinor = parseMajorToMinor(input.signedAmountMajor, ctx.minorUnitExponent);
    if (signedAmountMinor === 0n) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Adjustment amount cannot be zero');
    }
    if (input.projectId) assertProjectAccess(ctx, input.projectId);

    const worker = await prisma.worker.findFirst({
      where: { id: workerId, organizationId: ctx.organizationId! },
    });
    if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

    const adjustment = await prisma.workerAdjustment.create({
      data: {
        organizationId: ctx.organizationId!,
        workerId,
        projectId: input.projectId ?? null,
        adjustmentDate: parseDateStrToUtcMidnight(input.adjustmentDate),
        signedAmountMinor,
        reason: input.reason.trim(),
        relatedAttendanceId: input.relatedAttendanceId ?? null,
        status: 'APPROVED',
        createdById: ctx.userId,
        approvedById: ctx.userId,
        approvedAt: new Date(),
      },
    });

    await recordAuditLog(
      auditFromContext(ctx, 'WORKER_ADJUSTMENT_CREATED', 'WorkerAdjustment', adjustment.id, {
        workerId,
        signedAmountMinor,
        reason: input.reason,
      })
    );
    return adjustment;
  },

  async assignProjects(ctx: RequestContext, workerId: string, projectIds: string[]) {
    const worker = await prisma.worker.findFirst({
      where: { id: workerId, organizationId: ctx.organizationId! },
    });
    if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

    const validProjects = await prisma.project.findMany({
      where: { organizationId: ctx.organizationId!, id: { in: projectIds } },
      select: { id: true },
    });
    for (const p of validProjects) assertProjectAccess(ctx, p.id);

    await prisma.$transaction(async (tx) => {
      await tx.projectWorker.updateMany({
        where: { organizationId: ctx.organizationId!, workerId },
        data: { isActive: false, unassignedAt: new Date() },
      });
      for (const p of validProjects) {
        await tx.projectWorker.upsert({
          where: { projectId_workerId: { projectId: p.id, workerId } },
          update: { isActive: true, unassignedAt: null },
          create: {
            organizationId: ctx.organizationId!,
            projectId: p.id,
            workerId,
            isActive: true,
          },
        });
      }
    });
  },
};
