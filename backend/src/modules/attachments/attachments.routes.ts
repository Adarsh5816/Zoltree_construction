import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AttachmentEntityType } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { sha256Hex } from '../../infrastructure/crypto.js';
import { MAX_UPLOAD_BYTES, storageService, validateUploadBuffer } from '../../infrastructure/s3.js';
import { AppError, asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { assertProjectAccess, authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';

export const attachmentsRouter = Router();
attachmentsRouter.use(authenticate, requireOrg);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const uploadMetaSchema = z.object({
  entityType: z.nativeEnum(AttachmentEntityType),
  entityId: z.string().min(1),
  projectId: z.string().optional(),
});

attachmentsRouter.post(
  '/upload',
  requirePermission('attachments:upload'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    if (!req.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'No file uploaded');
    }
    const meta = uploadMetaSchema.parse(req.body);
    if (meta.projectId) {
      assertProjectAccess(ctx, meta.projectId);
    }

    try {
      validateUploadBuffer(req.file.mimetype, req.file.buffer);
    } catch (err) {
      throw new AppError(400, 'INVALID_FILE', (err as Error).message);
    }

    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `org/${ctx.organizationId}/${meta.entityType.toLowerCase()}/${Date.now()}-${safeName}`;
    await storageService.putObject(storageKey, req.file.buffer, req.file.mimetype);

    const attachment = await prisma.attachment.create({
      data: {
        organizationId: ctx.organizationId!,
        entityType: meta.entityType,
        entityId: meta.entityId,
        projectId: meta.projectId ?? null,
        fileName: safeName,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        storageKey,
        sha256: sha256Hex(req.file.buffer),
        uploadedById: ctx.userId,
      },
    });

    if (meta.entityType === 'ORG_LOGO' && ctx.orgRole === 'OWNER') {
      await prisma.organization.update({
        where: { id: ctx.organizationId! },
        data: { logoStorageKey: storageKey },
      });
    }

    res.status(201).json(serializeJsonSafe({ attachment }));
  })
);

attachmentsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType : undefined;
    const entityId = typeof req.query.entityId === 'string' ? req.query.entityId : undefined;

    if (projectId) assertProjectAccess(ctx, projectId);

    const attachments = await prisma.attachment.findMany({
      where: {
        organizationId: ctx.organizationId!,
        ...(projectId ? { projectId } : {}),
        ...(entityType ? { entityType: entityType as AttachmentEntityType } : {}),
        ...(entityId ? { entityId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(serializeJsonSafe({ attachments }));
  })
);

attachmentsRouter.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const ctx = req.ctx!;
    const att = await prisma.attachment.findFirst({
      where: { id: paramStr(req.params.id), organizationId: ctx.organizationId! },
    });
    if (!att) throw new AppError(404, 'NOT_FOUND', 'Attachment not found');

    if (att.projectId) {
      assertProjectAccess(ctx, att.projectId);
    }
    if (
      ctx.orgRole === 'CLIENT' &&
      !['PROJECT_DOCUMENT', 'SITE_PHOTO', 'INVOICE_PDF', 'ORG_LOGO'].includes(att.entityType)
    ) {
      throw new AppError(403, 'FORBIDDEN', 'Clients cannot access internal financial attachments');
    }

    const bytes = await storageService.getObject(att.storageKey);
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${att.fileName}"`);
    res.send(bytes);
  })
);
