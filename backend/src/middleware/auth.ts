import { Request, Response, NextFunction } from 'express';
import { OrgRole, SourceChannel } from '@prisma/client';
import { hasPermission, Permission } from '@zoltree/shared';
import { prisma } from '../infrastructure/prisma.js';
import { verifyAccessToken } from '../infrastructure/crypto.js';
import { AppError } from '../infrastructure/errors.js';

export interface RequestContext {
  userId: string;
  email: string;
  fullName: string;
  organizationId: string | null;
  orgRole: OrgRole | null;
  isPlatformAdmin: boolean;
  assignedProjectIds: string[] | 'ALL';
  timezone: string;
  currency: string;
  minorUnitExponent: number;
  channel: SourceChannel;
  ipAddress: string | null;
}

declare global {
  namespace Express {
    interface Request {
      ctx?: RequestContext;
    }
  }
}

export async function buildRequestContext(params: {
  userId: string;
  organizationId: string | null;
  channel: SourceChannel;
  ipAddress?: string | null;
}): Promise<RequestContext> {
  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true, fullName: true, isActive: true, isPlatformAdmin: true },
  });

  if (!user || !user.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'Account is inactive or does not exist');
  }

  let orgRole: OrgRole | null = null;
  let assignedProjectIds: string[] | 'ALL' = [];
  let timezone = 'Asia/Kolkata';
  let currency = 'INR';
  let minorUnitExponent = 2;

  if (params.organizationId) {
    const member = await prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: params.organizationId,
          userId: user.id,
        },
      },
      include: { organization: true },
    });

    if (!member || !member.isActive || member.organization.status !== 'ACTIVE') {
      throw new AppError(403, 'ORG_ACCESS_DENIED', 'Organization access is disabled or unauthorized');
    }

    orgRole = member.role;
    timezone = member.organization.timezone;
    currency = member.organization.currency;
    minorUnitExponent = member.organization.minorUnitExponent;

    if (
      member.scopeAllProjects ||
      member.role === 'OWNER' ||
      member.role === 'ACCOUNTANT'
    ) {
      assignedProjectIds = 'ALL';
    } else {
      const memberships = await prisma.projectMember.findMany({
        where: { organizationId: params.organizationId, userId: user.id },
        select: { projectId: true },
      });
      assignedProjectIds = memberships.map((m) => m.projectId);
    }
  }

  return {
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    organizationId: params.organizationId,
    orgRole,
    isPlatformAdmin: user.isPlatformAdmin,
    assignedProjectIds,
    timezone,
    currency,
    minorUnitExponent,
    channel: params.channel,
    ipAddress: params.ipAddress ?? null,
  };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const cookieToken = req.cookies?.zoltree_access_token as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const token = cookieToken ?? bearerToken;

    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const payload = verifyAccessToken(token);
    req.ctx = await buildRequestContext({
      userId: payload.sub,
      organizationId: payload.orgId,
      channel: 'WEB',
      ipAddress: req.ip ?? null,
    });
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, 'INVALID_TOKEN', 'Session expired or invalid'));
  }
}

export function requireOrg(req: Request, _res: Response, next: NextFunction): void {
  if (!req.ctx?.organizationId || !req.ctx.orgRole) {
    next(new AppError(403, 'ORG_REQUIRED', 'Active organization context is required'));
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.ctx?.orgRole || !hasPermission(req.ctx.orgRole, permission)) {
      next(new AppError(403, 'FORBIDDEN', `Missing required permission: ${permission}`));
      return;
    }
    next();
  };
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.ctx?.isPlatformAdmin) {
    next(new AppError(403, 'PLATFORM_ADMIN_REQUIRED', 'Zoltree platform administrator access required'));
    return;
  }
  next();
}

export function assertProjectAccess(ctx: RequestContext, projectId: string): void {
  if (!ctx.organizationId) {
    throw new AppError(403, 'ORG_REQUIRED', 'Organization required');
  }
  if (ctx.assignedProjectIds === 'ALL') return;
  if (!ctx.assignedProjectIds.includes(projectId)) {
    throw new AppError(403, 'PROJECT_ACCESS_DENIED', 'You are not assigned to this project');
  }
}

export function getProjectFilterForCtx(ctx: RequestContext): { in: string[] } | undefined {
  if (ctx.assignedProjectIds === 'ALL') return undefined;
  return { in: ctx.assignedProjectIds };
}
