import { Router } from 'express';
import { z } from 'zod';
import { InvoiceItemSourceType, InvoiceMarkupType, PaymentMethod } from '@prisma/client';
import { prisma, serializeJsonSafe } from '../../infrastructure/prisma.js';
import { AppError, asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { assertProjectAccess, getProjectFilterForCtx, authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { invoicesService } from './invoices.service.js';
import { renderHtmlToPdf } from '../../infrastructure/pdf.js';

export const invoicesRouter = Router();
invoicesRouter.use(authenticate, requireOrg);

invoicesRouter.get(
  '/',
  requirePermission('invoices:view'),
  asyncHandler(async (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    if (projectId) assertProjectAccess(req.ctx!, projectId);
    const projectScope = getProjectFilterForCtx(req.ctx!);

    const invoices = await prisma.invoice.findMany({
      where: {
        organizationId: req.ctx!.organizationId!,
        ...(projectId ? { projectId } : projectScope ? { projectId: projectScope } : {}),
        ...(req.ctx!.orgRole === 'CLIENT' ? { status: { notIn: ['DRAFT', 'CANCELLED'] } } : {}),
      },
      include: {
        project: { select: { id: true, name: true, referenceNo: true } },
        client: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(serializeJsonSafe({ invoices }));
  })
);

invoicesRouter.get(
  '/projects/:projectId/eligible-sources',
  requirePermission('invoices:manage'),
  asyncHandler(async (req, res) => {
    const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.from);
    const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.to);
    const data = await invoicesService.getEligibleSources(req.ctx!, paramStr(req.params.projectId), from, to);
    res.json(serializeJsonSafe(data));
  })
);

invoicesRouter.post(
  '/projects/:projectId',
  requirePermission('invoices:manage'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        billingPeriodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        billingPeriodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        wageAccrualIds: z.array(z.string()).optional(),
        groupLabourIds: z.array(z.string()).optional(),
        expenseIds: z.array(z.string()).optional(),
        customItems: z
          .array(
            z.object({
              description: z.string().min(1).max(250),
              quantity: z.union([z.string(), z.number()]).optional(),
              unit: z.string().max(20).optional(),
              unitPriceMajor: z.union([z.string(), z.number()]),
            })
          )
          .optional(),
        serviceChargeBps: z.coerce.number().int().min(0).max(10000).optional(),
        markupType: z.nativeEnum(InvoiceMarkupType).optional(),
        markupValueMajorOrBps: z.union([z.string(), z.number()]).optional(),
        discountMajor: z.union([z.string(), z.number()]).optional(),
        gstRateBps: z.coerce.number().int().min(0).max(5000).optional(),
        isInterstateGst: z.boolean().optional(),
        advanceAppliedMajor: z.union([z.string(), z.number()]).optional(),
        paymentTerms: z.string().max(1000).optional(),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);

    const invoice = await invoicesService.createDraftInvoice(req.ctx!, paramStr(req.params.projectId), body);
    res.status(201).json(serializeJsonSafe({ invoice }));
  })
);

invoicesRouter.get(
  '/:id',
  requirePermission('invoices:view'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findFirst({
      where: { id: paramStr(req.params.id), organizationId: req.ctx!.organizationId! },
      include: {
        project: { select: { id: true, name: true, referenceNo: true } },
        client: true,
        items: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!inv) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');
    assertProjectAccess(req.ctx!, inv.projectId);
    if (req.ctx!.orgRole === 'CLIENT' && inv.status === 'DRAFT') {
      throw new AppError(403, 'FORBIDDEN', 'Clients cannot view draft invoices');
    }
    res.json(serializeJsonSafe({ invoice: inv }));
  })
);

invoicesRouter.patch(
  '/:id',
  requirePermission('invoices:manage'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        items: z
          .array(
            z.object({
              sourceType: z.nativeEnum(InvoiceItemSourceType).optional(),
              description: z.string().min(1).max(250),
              quantity: z.union([z.string(), z.number()]).optional(),
              unit: z.string().max(20).optional(),
              unitPriceMajor: z.union([z.string(), z.number()]),
            })
          )
          .optional(),
        serviceChargeBps: z.coerce.number().int().min(0).max(10000).optional(),
        markupType: z.nativeEnum(InvoiceMarkupType).optional(),
        markupValueMajorOrBps: z.union([z.string(), z.number()]).optional(),
        discountMajor: z.union([z.string(), z.number()]).optional(),
        gstRateBps: z.coerce.number().int().min(0).max(5000).optional(),
        isInterstateGst: z.boolean().optional(),
        advanceAppliedMajor: z.union([z.string(), z.number()]).optional(),
        paymentTerms: z.string().max(1000).optional(),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);
    const invoice = await invoicesService.updateDraftInvoice(req.ctx!, paramStr(req.params.id), body);
    res.json(serializeJsonSafe({ invoice }));
  })
);

invoicesRouter.post(
  '/:id/issue',
  requirePermission('invoices:issue'),
  asyncHandler(async (req, res) => {
    const invoice = await invoicesService.issueInvoice(req.ctx!, paramStr(req.params.id));
    res.json(serializeJsonSafe({ invoice }));
  })
);

invoicesRouter.post(
  '/:id/payments',
  requirePermission('invoices:record_payment'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        amountMajor: z.union([z.string(), z.number()]),
        paymentMethod: z.nativeEnum(PaymentMethod).default('BANK_TRANSFER'),
        transactionRef: z.string().max(100).optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);
    const result = await invoicesService.recordInvoicePayment(req.ctx!, paramStr(req.params.id), body);
    res.status(201).json(serializeJsonSafe(result));
  })
);

invoicesRouter.post(
  '/:id/cancel',
  requirePermission('invoices:issue'),
  asyncHandler(async (req, res) => {
    const invoice = await invoicesService.cancelInvoice(req.ctx!, paramStr(req.params.id));
    res.json(serializeJsonSafe({ invoice }));
  })
);

invoicesRouter.get(
  '/:id/pdf',
  requirePermission('invoices:view'),
  asyncHandler(async (req, res) => {
    const { html, fileName } = await invoicesService.buildInvoicePdfHtml(req.ctx!, paramStr(req.params.id));
    const pdf = await renderHtmlToPdf(html);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdf);
  })
);
