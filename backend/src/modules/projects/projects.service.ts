import { BillingMethod, BudgetCategory, DayWorkStatus, Prisma, ProjectStatus } from '@prisma/client';
import { parseDateStrToUtcMidnight, parseMajorToMinor } from '@zoltree/shared';
import { prisma } from '../../infrastructure/prisma.js';
import { AppError } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { assertProjectAccess, getProjectFilterForCtx, RequestContext } from '../../middleware/auth.js';

export interface CreateProjectInput {
  referenceNo: string;
  name: string;
  projectType?: string;
  startDate?: string;
  expectedCompletionDate?: string;
  status?: ProjectStatus;
  estimatedBudgetMajor?: string | number;
  contractAmountMajor?: string | number;
  billingMethod?: BillingMethod;
  managerUserId?: string;
  supervisorIds?: string[];
  clientId?: string;
  description?: string;
  ownerName?: string;
  ownerPhone?: string;
  ownerEmail?: string;
  ownerAddress?: string;
}

export const projectsService = {
  async listProjects(ctx: RequestContext, filters?: { status?: ProjectStatus; search?: string }) {
    const projectScope = getProjectFilterForCtx(ctx);
    return prisma.project.findMany({
      where: {
        organizationId: ctx.organizationId!,
        ...(projectScope ? { id: projectScope } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.search
          ? {
              OR: [
                { name: { contains: filters.search, mode: 'insensitive' } },
                { referenceNo: { contains: filters.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        manager: { select: { id: true, fullName: true, email: true } },
        client: { select: { id: true, name: true } },
        members: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
        _count: { select: { assignedWorkers: true } },
      },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    });
  },

  async createProject(ctx: RequestContext, input: CreateProjectInput) {
    const exp = ctx.minorUnitExponent;
    const estimatedBudgetMinor =
      input.estimatedBudgetMajor !== undefined ? parseMajorToMinor(input.estimatedBudgetMajor, exp) : 0n;
    const contractAmountMinor =
      input.contractAmountMajor !== undefined ? parseMajorToMinor(input.contractAmountMajor, exp) : 0n;

    return prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          organizationId: ctx.organizationId!,
          clientId: input.clientId ?? null,
          referenceNo: input.referenceNo.trim().toUpperCase(),
          name: input.name.trim(),
          projectType: input.projectType?.trim() || 'General Construction',
          startDate: input.startDate ? parseDateStrToUtcMidnight(input.startDate) : null,
          expectedCompletionDate: input.expectedCompletionDate
            ? parseDateStrToUtcMidnight(input.expectedCompletionDate)
            : null,
          status: input.status ?? 'ACTIVE',
          estimatedBudgetMinor,
          contractAmountMinor,
          billingMethod: input.billingMethod ?? 'FIXED_PRICE',
          managerUserId: input.managerUserId ?? null,
          description: input.description ?? null,
          ownerName: input.ownerName ?? null,
          ownerPhone: input.ownerPhone ?? null,
          ownerEmail: input.ownerEmail ?? null,
          ownerAddress: input.ownerAddress ?? null,
        },
      });

      await tx.projectBudget.create({
        data: {
          organizationId: ctx.organizationId!,
          projectId: project.id,
          category: 'TOTAL',
          allocatedAmountMinor: estimatedBudgetMinor,
        },
      });

      const memberInserts: Prisma.ProjectMemberCreateManyInput[] = [];
      if (input.managerUserId) {
        memberInserts.push({
          organizationId: ctx.organizationId!,
          projectId: project.id,
          userId: input.managerUserId,
          projectRole: 'MANAGER',
        });
      }
      for (const supId of input.supervisorIds ?? []) {
        if (supId !== input.managerUserId) {
          memberInserts.push({
            organizationId: ctx.organizationId!,
            projectId: project.id,
            userId: supId,
            projectRole: 'SUPERVISOR',
          });
        }
      }
      if (memberInserts.length > 0) {
        await tx.projectMember.createMany({ data: memberInserts, skipDuplicates: true });
      }

      await recordAuditLog(
        auditFromContext(ctx, 'PROJECT_CREATED', 'Project', project.id, {
          referenceNo: project.referenceNo,
          name: project.name,
        }),
        tx
      );

      return project;
    });
  },

  async getProjectById(ctx: RequestContext, projectId: string) {
    assertProjectAccess(ctx, projectId);
    const project = await prisma.project.findFirst({
      where: { id: projectId, organizationId: ctx.organizationId! },
      include: {
        manager: { select: { id: true, fullName: true, email: true, phone: true } },
        locationCapturedBy: { select: { id: true, fullName: true } },
        client: true,
        budgets: true,
        members: {
          include: { user: { select: { id: true, fullName: true, email: true, phone: true } } },
        },
      },
    });
    if (!project) throw new AppError(404, 'NOT_FOUND', 'Project not found');
    return project;
  },

  async updateProject(ctx: RequestContext, projectId: string, patch: Partial<CreateProjectInput>) {
    assertProjectAccess(ctx, projectId);
    const existing = await prisma.project.findFirst({
      where: { id: projectId, organizationId: ctx.organizationId! },
    });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Project not found');

    const exp = ctx.minorUnitExponent;
    const updated = await prisma.project.update({
      where: { id: existing.id },
      data: {
        name: patch.name?.trim(),
        projectType: patch.projectType?.trim(),
        startDate: patch.startDate ? parseDateStrToUtcMidnight(patch.startDate) : undefined,
        expectedCompletionDate: patch.expectedCompletionDate
          ? parseDateStrToUtcMidnight(patch.expectedCompletionDate)
          : undefined,
        status: patch.status,
        estimatedBudgetMinor:
          patch.estimatedBudgetMajor !== undefined
            ? parseMajorToMinor(patch.estimatedBudgetMajor, exp)
            : undefined,
        contractAmountMinor:
          patch.contractAmountMajor !== undefined
            ? parseMajorToMinor(patch.contractAmountMajor, exp)
            : undefined,
        billingMethod: patch.billingMethod,
        managerUserId: patch.managerUserId,
        description: patch.description,
        ownerName: patch.ownerName,
        ownerPhone: patch.ownerPhone,
        ownerEmail: patch.ownerEmail,
        ownerAddress: patch.ownerAddress,
      },
    });

    await recordAuditLog(
      auditFromContext(ctx, 'PROJECT_UPDATED', 'Project', updated.id, patch)
    );
    return updated;
  },

  async saveGpsLocation(
    ctx: RequestContext,
    projectId: string,
    coords: { latitude: number; longitude: number; accuracyMeters?: number }
  ) {
    assertProjectAccess(ctx, projectId);
    const existing = await prisma.project.findFirst({
      where: { id: projectId, organizationId: ctx.organizationId! },
    });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Project not found');

    const googleMapsUrl = `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
    const updated = await prisma.project.update({
      where: { id: existing.id },
      data: {
        siteLatitude: new Prisma.Decimal(coords.latitude.toFixed(7)),
        siteLongitude: new Prisma.Decimal(coords.longitude.toFixed(7)),
        siteGpsAccuracyM:
          coords.accuracyMeters !== undefined
            ? new Prisma.Decimal(coords.accuracyMeters.toFixed(2))
            : null,
        siteLocationCapturedAt: new Date(),
        siteLocationCapturedById: ctx.userId,
        googleMapsUrl,
      },
      include: {
        locationCapturedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      auditFromContext(ctx, 'PROJECT_GPS_CAPTURED', 'Project', projectId, coords)
    );
    return updated;
  },

  async upsertBudgetLine(
    ctx: RequestContext,
    projectId: string,
    category: BudgetCategory,
    amountMajor: string | number,
    notes?: string
  ) {
    assertProjectAccess(ctx, projectId);
    const allocatedAmountMinor = parseMajorToMinor(amountMajor, ctx.minorUnitExponent);
    return prisma.projectBudget.upsert({
      where: { projectId_category: { projectId, category } },
      update: { allocatedAmountMinor, notes },
      create: {
        organizationId: ctx.organizationId!,
        projectId,
        category,
        allocatedAmountMinor,
        notes,
      },
    });
  },

  async upsertDailySiteLog(
    ctx: RequestContext,
    projectId: string,
    dateStr: string,
    input: { dayStatus?: DayWorkStatus; workDescription?: string; notes?: string }
  ) {
    assertProjectAccess(ctx, projectId);
    const logDate = parseDateStrToUtcMidnight(dateStr);
    const log = await prisma.dailySiteLog.upsert({
      where: {
        organizationId_projectId_logDate: {
          organizationId: ctx.organizationId!,
          projectId,
          logDate,
        },
      },
      update: {
        dayStatus: input.dayStatus,
        workDescription: input.workDescription,
        notes: input.notes,
        updatedById: ctx.userId,
      },
      create: {
        organizationId: ctx.organizationId!,
        projectId,
        logDate,
        dayStatus: input.dayStatus ?? 'WORK_DAY',
        workDescription: input.workDescription,
        notes: input.notes,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
    });
    await recordAuditLog(
      auditFromContext(ctx, 'DAILY_SITE_LOG_SAVED', 'DailySiteLog', log.id, {
        projectId,
        date: dateStr,
        dayStatus: log.dayStatus,
      })
    );
    return log;
  },
};
