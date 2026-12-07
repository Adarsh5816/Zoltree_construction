import { Router } from 'express';
import { z } from 'zod';
import { OrgRole } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import {
  decryptSensitive,
  encryptSensitive,
  hashPassword,
  maskSensitiveTail,
} from '../../infrastructure/crypto.js';
import { AppError, asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { auditFromContext, recordAuditLog } from '../../infrastructure/audit.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';

export const organizationsRouter = Router();
organizationsRouter.use(authenticate, requireOrg);

const updateOrgSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  gstin: z.string().max(32).nullable().optional(),
  pan: z.string().max(20).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  email: z.string().email().nullable().optional(),
  currency: z.string().min(3).max(5).optional(),
  timezone: z.string().min(2).max(64).optional(),
  invoicePrefix: z.string().min(1).max(12).optional(),
  defaultServiceChargeBps: z.coerce.number().int().min(0).max(10000).optional(),
  defaultGstBps: z.coerce.number().int().min(0).max(5000).optional(),
  bankName: z.string().max(100).nullable().optional(),
  bankAccountNo: z.string().max(40).nullable().optional(),
  bankIfsc: z.string().max(20).nullable().optional(),
  bankBranch: z.string().max(100).nullable().optional(),
  invoiceTerms: z.string().max(2000).nullable().optional(),
  revenueRecognitionMethod: z.enum(['INVOICED', 'CASH_RECEIVED', 'ACCRUAL']).optional(),
  budgetAlertThresholdPct: z.coerce.number().int().min(10).max(100).optional(),
  reminderHourLocal: z.coerce.number().int().min(0).max(23).optional(),
});

organizationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const org = await prisma.organization.findUnique({
      where: { id: ctx.organizationId! },
      include: { subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!org) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

    const isClient = ctx.orgRole === 'CLIENT';
    const bankAccountMasked = org.bankAccountNoEnc
      ? maskSensitiveTail(decryptSensitive(org.bankAccountNoEnc), 4)
      : null;

    res.json(
      serializeJsonSafe({
        id: org.id,
        name: org.name,
        slug: org.slug,
        logoStorageKey: org.logoStorageKey,
        gstin: org.gstin,
        address: org.address,
        phone: org.phone,
        email: org.email,
        currency: org.currency,
        minorUnitExponent: org.minorUnitExponent,
        timezone: org.timezone,
        ...(isClient
          ? {}
          : {
              pan: org.pan,
              invoicePrefix: org.invoicePrefix,
              defaultServiceChargeBps: org.defaultServiceChargeBps,
              defaultGstBps: org.defaultGstBps,
              bankName: org.bankName,
              bankAccountMasked,
              bankIfsc: org.bankIfsc,
              bankBranch: org.bankBranch,
              invoiceTerms: org.invoiceTerms,
              revenueRecognitionMethod: org.revenueRecognitionMethod,
              budgetAlertThresholdPct: org.budgetAlertThresholdPct,
              reminderHourLocal: org.reminderHourLocal,
              subscription: org.subscriptions[0] ?? null,
            }),
      })
    );
  })
);

organizationsRouter.patch(
  '/',
  requirePermission('org:manage_settings'),
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const body = updateOrgSchema.parse(req.body);

    const data: Record<string, unknown> = { ...body };
    if (body.bankAccountNo !== undefined) {
      delete data.bankAccountNo;
      data.bankAccountNoEnc = body.bankAccountNo ? encryptSensitive(body.bankAccountNo) : null;
    }

    const updated = await prisma.organization.update({
      where: { id: ctx.organizationId! },
      data,
    });

    await recordAuditLog(
      auditFromContext(ctx, 'ORGANIZATION_UPDATED', 'Organization', updated.id, {
        fields: Object.keys(body),
      })
    );

    res.json(serializeJsonSafe({ ...updated, bankAccountNoEnc: undefined }));
  })
);

organizationsRouter.get(
  '/members',
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    if (ctx.orgRole === 'CLIENT') {
      throw new AppError(403, 'FORBIDDEN', 'Clients cannot list organization members');
    }

    const members = await prisma.organizationMember.findMany({
      where: { organizationId: ctx.organizationId! },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            phone: true,
            isActive: true,
            lastLoginAt: true,
            projectMemberships: {
              where: { organizationId: ctx.organizationId! },
              select: { projectId: true, projectRole: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    res.json(serializeJsonSafe({ members }));
  })
);

const createMemberSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(100),
  phone: z.string().max(20).optional(),
  password: z.string().min(8).max(128),
  role: z.nativeEnum(OrgRole),
  scopeAllProjects: z.boolean().optional(),
  projectIds: z.array(z.string()).optional(),
});

organizationsRouter.post(
  '/members',
  requirePermission('org:manage_members'),
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const body = createMemberSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const member = await prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({ where: { email } });
      if (!user) {
        user = await tx.user.create({
          data: {
            email,
            fullName: body.fullName.trim(),
            phone: body.phone ?? null,
            passwordHash: await hashPassword(body.password),
          },
        });
      }

      const existingMember = await tx.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId: ctx.organizationId!, userId: user.id },
        },
      });
      if (existingMember) {
        throw new AppError(409, 'MEMBER_EXISTS', 'User is already a member of this organization');
      }

      const created = await tx.organizationMember.create({
        data: {
          organizationId: ctx.organizationId!,
          userId: user.id,
          role: body.role,
          scopeAllProjects:
            body.scopeAllProjects ?? (body.role === 'OWNER' || body.role === 'ACCOUNTANT'),
          invitedById: ctx.userId,
        },
        include: { user: { select: { id: true, email: true, fullName: true, phone: true } } },
      });

      if (body.projectIds?.length) {
        const validProjects = await tx.project.findMany({
          where: { organizationId: ctx.organizationId!, id: { in: body.projectIds } },
          select: { id: true },
        });
        const projRole =
          body.role === 'PROJECT_MANAGER'
            ? 'MANAGER'
            : body.role === 'CLIENT'
              ? 'CLIENT_VIEWER'
              : 'SUPERVISOR';
        for (const p of validProjects) {
          await tx.projectMember.create({
            data: {
              organizationId: ctx.organizationId!,
              projectId: p.id,
              userId: user.id,
              projectRole: projRole,
            },
          });
        }
      }

      await recordAuditLog(
        auditFromContext(ctx, 'ORG_MEMBER_ADDED', 'OrganizationMember', created.id, {
          email,
          role: body.role,
        }),
        tx
      );

      return created;
    });

    res.status(201).json(serializeJsonSafe({ member }));
  })
);

const updateMemberSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  phone: z.string().max(20).nullable().optional(),
  password: z.string().min(8).max(128).optional(),
  role: z.nativeEnum(OrgRole).optional(),
  scopeAllProjects: z.boolean().optional(),
  isActive: z.boolean().optional(),
  projectIds: z.array(z.string()).optional(),
});

organizationsRouter.patch(
  '/members/:memberId',
  requirePermission('org:manage_members'),
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const body = updateMemberSchema.parse(req.body);
    const existing = await prisma.organizationMember.findFirst({
      where: { id: paramStr(req.params.memberId), organizationId: ctx.organizationId! },
    });
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Member not found');

    const newPasswordHash = body.password ? await hashPassword(body.password) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      if (body.fullName !== undefined || body.phone !== undefined || newPasswordHash !== undefined) {
        await tx.user.update({
          where: { id: existing.userId },
          data: {
            ...(body.fullName !== undefined ? { fullName: body.fullName.trim() } : {}),
            ...(body.phone !== undefined ? { phone: body.phone?.trim() || null } : {}),
            ...(newPasswordHash !== undefined ? { passwordHash: newPasswordHash } : {}),
          },
        });
      }

      const mem = await tx.organizationMember.update({
        where: { id: existing.id },
        data: {
          role: body.role ?? existing.role,
          scopeAllProjects: body.scopeAllProjects ?? existing.scopeAllProjects,
          isActive: body.isActive ?? existing.isActive,
        },
        include: { user: { select: { id: true, email: true, fullName: true, phone: true } } },
      });

      if (body.projectIds) {
        await tx.projectMember.deleteMany({
          where: { organizationId: ctx.organizationId!, userId: existing.userId },
        });
        const validProjects = await tx.project.findMany({
          where: { organizationId: ctx.organizationId!, id: { in: body.projectIds } },
          select: { id: true },
        });
        const effectiveRole = body.role ?? existing.role;
        const projRole =
          effectiveRole === 'PROJECT_MANAGER'
            ? 'MANAGER'
            : effectiveRole === 'CLIENT'
              ? 'CLIENT_VIEWER'
              : 'SUPERVISOR';
        for (const p of validProjects) {
          await tx.projectMember.create({
            data: {
              organizationId: ctx.organizationId!,
              projectId: p.id,
              userId: existing.userId,
              projectRole: projRole,
            },
          });
        }
      }

      await recordAuditLog(
        auditFromContext(ctx, 'ORG_MEMBER_UPDATED', 'OrganizationMember', mem.id, body),
        tx
      );
      return mem;
    });

    res.json(serializeJsonSafe({ member: updated }));
  })
);

organizationsRouter.get(
  '/worker-categories',
  asyncHandler(async (req, res) => {
    const categories = await prisma.workerCategory.findMany({
      where: { organizationId: req.ctx!.organizationId!, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    res.json(serializeJsonSafe({ categories }));
  })
);

organizationsRouter.post(
  '/worker-categories',
  requirePermission('workers:create'),
  asyncHandler(async (req, res) => {
    const { name } = z.object({ name: z.string().min(2).max(50) }).parse(req.body);
    const category = await prisma.workerCategory.create({
      data: {
        organizationId: req.ctx!.organizationId!,
        name: name.trim(),
        isDefault: false,
      },
    });
    res.status(201).json(serializeJsonSafe({ category }));
  })
);

organizationsRouter.get(
  '/audit-logs',
  requirePermission('org:manage_settings'),
  asyncHandler(async (req, res) => {
    const logs = await prisma.auditLog.findMany({
      where: { organizationId: req.ctx!.organizationId! },
      include: { actor: { select: { id: true, fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json(serializeJsonSafe({ logs }));
  })
);
