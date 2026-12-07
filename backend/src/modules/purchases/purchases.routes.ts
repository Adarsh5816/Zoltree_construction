import { Router } from 'express';
import { z } from 'zod';
import { ExpenseCategory, ExpensePaymentStatus, PaymentMethod } from '@prisma/client';
import { serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { purchasesService } from './purchases.service.js';

export const purchasesRouter = Router();
purchasesRouter.use(authenticate, requireOrg);

purchasesRouter.get(
  '/vendors',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const vendors = await purchasesService.listVendors(req.ctx!, search);
    res.json(serializeJsonSafe({ vendors }));
  })
);

purchasesRouter.post(
  '/vendors',
  requirePermission('purchases:create'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        contactPerson: z.string().max(100).optional(),
        phone: z.string().max(30).optional(),
        email: z.string().email().optional().or(z.literal('')),
        gstin: z.string().max(30).optional(),
        address: z.string().max(500).optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);
    const vendor = await purchasesService.createVendor(req.ctx!, {
      ...body,
      email: body.email || undefined,
    });
    res.status(201).json(serializeJsonSafe({ vendor }));
  })
);

purchasesRouter.get(
  '/projects/:projectId/expenses',
  asyncHandler(async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const vendorId = typeof req.query.vendorId === 'string' ? req.query.vendorId : undefined;
    const expenses = await purchasesService.listProjectExpenses(req.ctx!, paramStr(req.params.projectId), {
      from,
      to,
      vendorId,
    });
    res.json(serializeJsonSafe({ expenses }));
  })
);

purchasesRouter.post(
  '/projects/:projectId/expenses',
  requirePermission('purchases:create'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        vendorId: z.string().optional(),
        purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        category: z.nativeEnum(ExpenseCategory).optional(),
        isQuickEntry: z.boolean().optional(),
        items: z
          .array(
            z.object({
              itemName: z.string().min(1).max(150),
              quantity: z.union([z.string(), z.number()]).optional(),
              unit: z.string().max(20).optional(),
              unitPriceMajor: z.union([z.string(), z.number()]).optional(),
              lineTotalMajor: z.union([z.string(), z.number()]).optional(),
            })
          )
          .min(1),
        paymentStatus: z.nativeEnum(ExpensePaymentStatus).optional(),
        paidAmountMajor: z.union([z.string(), z.number()]).optional(),
        paymentMethod: z.nativeEnum(PaymentMethod).optional(),
        paymentSource: z.string().max(100).optional(),
        transactionRef: z.string().max(100).optional(),
        notes: z.string().max(1000).optional(),
      })
      .parse(req.body);

    const expense = await purchasesService.createExpense(req.ctx!, {
      projectId: paramStr(req.params.projectId),
      ...body,
    });
    res.status(201).json(serializeJsonSafe({ expense }));
  })
);

purchasesRouter.post(
  '/vendor-payments',
  requirePermission('purchases:pay_vendor'),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        vendorId: z.string().min(1),
        paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        amountMajor: z.union([z.string(), z.number()]),
        paymentMethod: z.nativeEnum(PaymentMethod).default('BANK_TRANSFER'),
        paymentSource: z.string().max(100).optional(),
        transactionRef: z.string().max(100).optional(),
        projectId: z.string().optional(),
        expenseAllocations: z
          .array(
            z.object({
              expenseId: z.string().min(1),
              amountMajor: z.union([z.string(), z.number()]),
            })
          )
          .optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);

    const payment = await purchasesService.recordVendorPayment(req.ctx!, body);
    res.status(201).json(serializeJsonSafe({ payment }));
  })
);
