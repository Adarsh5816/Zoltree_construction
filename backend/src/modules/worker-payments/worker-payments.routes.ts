import { Router } from 'express';
import { z } from 'zod';
import { AllocationStrategy, PaymentMethod, WorkerPaymentType } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { workerPaymentsService } from './worker-payments.service.js';
import { renderHtmlToPdf } from '../../infrastructure/pdf.js';

export const workerPaymentsRouter = Router();
workerPaymentsRouter.use(authenticate, requireOrg);

workerPaymentsRouter.post(
  '/preview',
  requirePermission('workers:read'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        workerId: z.string().min(1),
        amountMajor: z.union([z.string(), z.number()]).optional(),
      })
      .parse(req.body);
    const preview = await workerPaymentsService.previewPayment(
      req.ctx!,
      body.workerId,
      body.amountMajor
    );
    res.json(serializeJsonSafe(preview));
  })
);

workerPaymentsRouter.post(
  '/',
  requirePermission('worker_payments:create'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        workerId: z.string().min(1),
        paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        amountMajor: z.union([z.string(), z.number()]),
        paymentType: z.nativeEnum(WorkerPaymentType).default('WAGE_SETTLEMENT'),
        paymentMethod: z.nativeEnum(PaymentMethod).default('CASH'),
        paymentSource: z.string().max(100).optional(),
        transactionRef: z.string().max(100).optional(),
        allocationStrategy: z.nativeEnum(AllocationStrategy).default('FIFO_OLDEST'),
        projectId: z.string().optional(),
        projectSplits: z
          .array(
            z.object({
              projectId: z.string().min(1),
              amountMajor: z.union([z.string(), z.number()]),
            })
          )
          .optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);

    const payment = await workerPaymentsService.recordPayment(req.ctx!, body);
    res.status(201).json(serializeJsonSafe({ payment }));
  })
);

workerPaymentsRouter.get(
  '/',
  requirePermission('workers:read'),
  asyncHandler(async (req, res) => {
    const workerId = typeof req.query.workerId === 'string' ? req.query.workerId : undefined;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;

    const payments = await prisma.workerPayment.findMany({
      where: {
        organizationId: req.ctx!.organizationId!,
        ...(workerId ? { workerId } : {}),
        ...(projectId ? { allocations: { some: { projectId } } } : {}),
      },
      include: {
        worker: { include: { category: true } },
        allocations: { include: { project: { select: { id: true, name: true, referenceNo: true } } } },
      },
      orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    res.json(serializeJsonSafe({ payments }));
  })
);

workerPaymentsRouter.get(
  '/:id/receipt',
  requirePermission('workers:read'),
  asyncHandler(async (req, res) => {
    const { html, fileName } = await workerPaymentsService.buildReceiptHtml(req.ctx!, paramStr(req.params.id));
    const pdf = await renderHtmlToPdf(html);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdf);
  })
);
