import { AllocationStrategy, PaymentMethod, WorkerPaymentType } from '@prisma/client';
import {
  formatMinorToMajor,
  hasPermission,
  parseDateStrToUtcMidnight,
  parseMajorToMinor,
  sumMinor,
} from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, RequestContext } from '../../middleware/auth.js';
import { workersService } from '../workers/workers.service.js';

export interface RecordWorkerPaymentInput {
  workerId: string;
  paymentDate: string;
  amountMajor: string | number;
  paymentType: WorkerPaymentType;
  paymentMethod: PaymentMethod;
  paymentSource?: string;
  transactionRef?: string;
  allocationStrategy: AllocationStrategy;
  projectId?: string;
  projectSplits?: Array<{ projectId: string; amountMajor: string | number }>;
  notes?: string;
}

export const workerPaymentsService = {
  async previewPayment(
    ctx: RequestContext,
    workerId: string,
    proposedAmountMajor?: string | number
  ) {
    const worker = await prisma.worker.findFirst({
      where: { id: workerId, organizationId: ctx.organizationId! },
      include: { category: true },
    });
    if (!worker) throw new AppError(404, 'NOT_FOUND', 'Worker not found');

    const balancesMap = await workersService.computeWorkerBalances(ctx.organizationId!, [worker.id]);
    const bal = balancesMap.get(worker.id)!;

    const accruals = await prisma.wageAccrual.findMany({
      where: { organizationId: ctx.organizationId!, workerId: worker.id, status: 'ACTIVE' },
      include: {
        project: { select: { id: true, name: true, referenceNo: true } },
        paymentAllocations: { select: { allocatedAmountMinor: true } },
      },
      orderBy: [{ accrualDate: 'asc' }, { createdAt: 'asc' }],
    });

    const unpaidByProject = new Map<
      string,
      { projectId: string; projectName: string; referenceNo: string; unpaidMinor: bigint }
    >();

    for (const acc of accruals) {
      const paid = sumMinor(acc.paymentAllocations.map((a) => a.allocatedAmountMinor));
      const rem = acc.totalWageMinor - paid;
      if (rem > 0n) {
        let entry = unpaidByProject.get(acc.projectId);
        if (!entry) {
          entry = {
            projectId: acc.projectId,
            projectName: acc.project.name,
            referenceNo: acc.project.referenceNo,
            unpaidMinor: 0n,
          };
          unpaidByProject.set(acc.projectId, entry);
        }
        entry.unpaidMinor += rem;
      }
    }

    const proposedMinor =
      proposedAmountMajor !== undefined && proposedAmountMajor !== ''
        ? parseMajorToMinor(proposedAmountMajor, ctx.minorUnitExponent)
        : 0n;

    return {
      worker: {
        id: worker.id,
        workerCode: worker.workerCode,
        fullName: worker.fullName,
        categoryName: worker.category.name,
      },
      totalWagesEarnedMinor: bal.totalEarnedWagesMinor + bal.openingPayableMinor + bal.totalAdjustmentsMinor,
      alreadyPaidMinor: bal.totalWagePaymentsMinor,
      outstandingWagesMinor: bal.outstandingWagesMinor,
      outstandingAdvanceMinor: bal.outstandingAdvanceMinor,
      proposedPaymentMinor: proposedMinor,
      remainingBalanceMinor: bal.outstandingWagesMinor - proposedMinor,
      unpaidByProject: Array.from(unpaidByProject.values()),
    };
  },

  async recordPayment(ctx: RequestContext, input: RecordWorkerPaymentInput) {
    const exp = ctx.minorUnitExponent;
    const amountMinor = parseMajorToMinor(input.amountMajor, exp);
    if (amountMinor <= 0n) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Payment amount must be greater than zero');
    }

    if (input.paymentType === 'ADVANCE' && !hasPermission(ctx.orgRole, 'worker_payments:advance')) {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to record worker advances');
    }

    const paymentDate = parseDateStrToUtcMidnight(input.paymentDate);

    return prisma.$transaction(async (tx) => {
      // Lock worker row to prevent concurrent over-allocation
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM workers WHERE id = ${input.workerId} AND "organizationId" = ${ctx.organizationId!} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Worker not found');
      }

      const org = await tx.organization.update({
        where: { id: ctx.organizationId! },
        data: { paymentNextSeq: { increment: 1 } },
        select: { paymentNextSeq: true, currency: true, minorUnitExponent: true },
      });
      const paymentRefNo = `WP-${String(org.paymentNextSeq - 1).padStart(4, '0')}`;

      const accruals = await tx.wageAccrual.findMany({
        where: { organizationId: ctx.organizationId!, workerId: input.workerId, status: 'ACTIVE' },
        include: { paymentAllocations: { select: { allocatedAmountMinor: true } } },
        orderBy: [{ accrualDate: 'asc' }, { createdAt: 'asc' }],
      });

      // Helper to allocate a slice across unpaid accruals of a project FIFO
      const allocateForProject = (
        targetProjectId: string,
        sliceMinor: bigint
      ): Array<{ projectId: string; wageAccrualId: string | null; allocatedAmountMinor: bigint }> => {
        const result: Array<{
          projectId: string;
          wageAccrualId: string | null;
          allocatedAmountMinor: bigint;
        }> = [];
        let remaining = sliceMinor;

        for (const acc of accruals) {
          if (remaining <= 0n) break;
          if (acc.projectId !== targetProjectId) continue;
          const alreadyAllocated = sumMinor(acc.paymentAllocations.map((a) => a.allocatedAmountMinor));
          const unpaid = acc.totalWageMinor - alreadyAllocated;
          if (unpaid <= 0n) continue;

          const take = remaining < unpaid ? remaining : unpaid;
          result.push({
            projectId: targetProjectId,
            wageAccrualId: acc.id,
            allocatedAmountMinor: take,
          });
          // Mutate in-memory so subsequent splits don't double-count
          acc.paymentAllocations.push({ allocatedAmountMinor: take });
          remaining -= take;
        }

        // If opening balance / adjustment exceeds individual accruals, attach unlinked project allocation
        if (remaining > 0n) {
          result.push({
            projectId: targetProjectId,
            wageAccrualId: null,
            allocatedAmountMinor: remaining,
          });
        }
        return result;
      };

      const allocationsToCreate: Array<{
        projectId: string;
        wageAccrualId: string | null;
        allocatedAmountMinor: bigint;
      }> = [];

      if (input.paymentType === 'ADVANCE' || input.allocationStrategy === 'ADVANCE') {
        const targetProject = input.projectId;
        if (targetProject) {
          assertProjectAccess(ctx, targetProject);
          allocationsToCreate.push({
            projectId: targetProject,
            wageAccrualId: null,
            allocatedAmountMinor: amountMinor,
          });
        } else {
          // Pick first assigned project if not explicitly provided
          const pw = await tx.projectWorker.findFirst({
            where: { organizationId: ctx.organizationId!, workerId: input.workerId, isActive: true },
          });
          if (!pw) {
            throw new AppError(400, 'PROJECT_REQUIRED', 'Specify a project for advance allocation');
          }
          allocationsToCreate.push({
            projectId: pw.projectId,
            wageAccrualId: null,
            allocatedAmountMinor: amountMinor,
          });
        }
      } else if (input.allocationStrategy === 'SINGLE_PROJECT') {
        if (!input.projectId) {
          throw new AppError(400, 'PROJECT_REQUIRED', 'Project ID is required for single-project allocation');
        }
        assertProjectAccess(ctx, input.projectId);
        allocationsToCreate.push(...allocateForProject(input.projectId, amountMinor));
      } else if (input.allocationStrategy === 'MULTI_PROJECT') {
        const splits = input.projectSplits ?? [];
        if (splits.length === 0) {
          throw new AppError(400, 'SPLITS_REQUIRED', 'Provide project splits for multi-project allocation');
        }
        let splitSum = 0n;
        for (const s of splits) {
          assertProjectAccess(ctx, s.projectId);
          const sMinor = parseMajorToMinor(s.amountMajor, exp);
          if (sMinor <= 0n) throw new AppError(400, 'INVALID_SPLIT', 'Split amounts must be positive');
          splitSum += sMinor;
          allocationsToCreate.push(...allocateForProject(s.projectId, sMinor));
        }
        if (splitSum !== amountMinor) {
          throw new AppError(
            400,
            'SPLIT_MISMATCH',
            `Project splits sum (${splitSum}) must equal payment amount (${amountMinor})`
          );
        }
      } else if (input.allocationStrategy === 'FIFO_OLDEST') {
        let remaining = amountMinor;
        for (const acc of accruals) {
          if (remaining <= 0n) break;
          const alreadyAllocated = sumMinor(acc.paymentAllocations.map((a) => a.allocatedAmountMinor));
          const unpaid = acc.totalWageMinor - alreadyAllocated;
          if (unpaid <= 0n) continue;
          const take = remaining < unpaid ? remaining : unpaid;
          allocationsToCreate.push({
            projectId: acc.projectId,
            wageAccrualId: acc.id,
            allocatedAmountMinor: take,
          });
          remaining -= take;
        }
        if (remaining > 0n) {
          // Apply remainder against opening/adjustment balance on worker's primary project
          const fallbackProj =
            input.projectId ??
            accruals[0]?.projectId ??
            (
              await tx.projectWorker.findFirst({
                where: { organizationId: ctx.organizationId!, workerId: input.workerId, isActive: true },
              })
            )?.projectId;
          if (!fallbackProj) {
            throw new AppError(
              400,
              'OVERPAYMENT_NO_PROJECT',
              'Remaining amount exceeds unpaid accruals; specify a project or record as Advance'
            );
          }
          allocationsToCreate.push({
            projectId: fallbackProj,
            wageAccrualId: null,
            allocatedAmountMinor: remaining,
          });
        }
      }

      // Enforce allocation invariant: sum(allocations) === amountMinor
      const allocTotal = sumMinor(allocationsToCreate.map((a) => a.allocatedAmountMinor));
      if (allocTotal !== amountMinor) {
        throw new AppError(500, 'ALLOCATION_INVARIANT_FAILED', 'Payment allocations do not sum to total amount');
      }

      const payment = await tx.workerPayment.create({
        data: {
          organizationId: ctx.organizationId!,
          workerId: input.workerId,
          paymentRefNo,
          paymentDate,
          amountMinor,
          paymentType: input.paymentType,
          paymentMethod: input.paymentMethod,
          paymentSource: input.paymentSource?.trim() || null,
          transactionRef: input.transactionRef?.trim() || null,
          allocationStrategy: input.allocationStrategy,
          notes: input.notes?.trim() || null,
          approvalStatus: 'APPROVED',
          sourceChannel: ctx.channel,
          createdById: ctx.userId,
          approvedById: ctx.userId,
          approvedAt: new Date(),
        },
      });

      await tx.workerPaymentAllocation.createMany({
        data: allocationsToCreate.map((a) => ({
          organizationId: ctx.organizationId!,
          workerPaymentId: payment.id,
          projectId: a.projectId,
          wageAccrualId: a.wageAccrualId,
          allocatedAmountMinor: a.allocatedAmountMinor,
        })),
      });

      await recordAuditLog(
        auditFromContext(ctx, 'WORKER_PAYMENT_RECORDED', 'WorkerPayment', payment.id, {
          paymentRefNo,
          workerId: input.workerId,
          amountMinor,
          paymentType: input.paymentType,
          allocationStrategy: input.allocationStrategy,
        }),
        tx
      );

      const fullPayment = await tx.workerPayment.findUnique({
        where: { id: payment.id },
        include: {
          worker: { include: { category: true } },
          allocations: { include: { project: { select: { id: true, name: true, referenceNo: true } } } },
        },
      });

      return fullPayment!;
    });
  },

  async buildReceiptHtml(ctx: RequestContext, paymentId: string): Promise<{ html: string; fileName: string }> {
    const payment = await prisma.workerPayment.findFirst({
      where: { id: paymentId, organizationId: ctx.organizationId! },
      include: {
        organization: true,
        worker: { include: { category: true } },
        allocations: { include: { project: true } },
      },
    });
    if (!payment) throw new AppError(404, 'NOT_FOUND', 'Payment not found');

    const bal = (await workersService.computeWorkerBalances(ctx.organizationId!, [payment.workerId])).get(
      payment.workerId
    )!;
    const fmt = (v: bigint) =>
      formatMinorToMajor(v, payment.organization.currency, payment.organization.minorUnitExponent);

    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
body { font-family: Arial, sans-serif; color: #0f172a; padding: 32px; }
.header { background: #0B1F3A; color: #fff; padding: 20px 24px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; }
.badge { background: #10B981; color: #fff; padding: 4px 10px; border-radius: 4px; font-size: 12px; font-weight: bold; }
.card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 20px; margin-top: 20px; }
table { width: 100%; border-collapse: collapse; margin-top: 12px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
.right { text-align: right; font-family: monospace; }
</style></head>
<body>
  <div class="header">
    <div>
      <h2 style="margin:0">${payment.organization.name}</h2>
      <div style="font-size:12px;opacity:.85">Powered by Zoltree SiteBooks — ABSORB AND UPGRADE</div>
    </div>
    <div style="text-align:right">
      <div class="badge">${payment.paymentType.replace('_', ' ')} RECEIPT</div>
      <div style="margin-top:6px;font-size:14px">${payment.paymentRefNo}</div>
    </div>
  </div>
  <div class="card">
    <p><strong>Worker:</strong> ${payment.worker.fullName} (${payment.worker.workerCode}) — ${payment.worker.category.name}</p>
    <p><strong>Payment Date:</strong> ${payment.paymentDate.toISOString().slice(0, 10)} &nbsp;|&nbsp; <strong>Method:</strong> ${payment.paymentMethod}${payment.transactionRef ? ` (${payment.transactionRef})` : ''}</p>
    <p><strong>Amount Paid:</strong> <span style="font-size:18px;font-weight:bold;color:#059669">${fmt(payment.amountMinor)}</span></p>
    <table>
      <thead><tr><th>Allocated Project</th><th class="right">Amount</th></tr></thead>
      <tbody>
        ${payment.allocations.map((a) => `<tr><td>${a.project.name} (${a.project.referenceNo})</td><td class="right">${fmt(a.allocatedAmountMinor)}</td></tr>`).join('')}
      </tbody>
    </table>
    <p style="margin-top:16px"><strong>Remaining Outstanding Wages:</strong> ${fmt(bal.outstandingWagesMinor)} &nbsp;|&nbsp; <strong>Advance Balance:</strong> ${fmt(bal.outstandingAdvanceMinor)}</p>
  </div>
</body>
</html>`;
    return { html, fileName: `${payment.paymentRefNo}.pdf` };
  },
};
