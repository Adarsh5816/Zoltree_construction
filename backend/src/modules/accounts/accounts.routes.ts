import { Router } from 'express';
import { z } from 'zod';
import { PaymentMethod } from '@prisma/client';
import { serializeJsonSafe } from '../../infrastructure/prisma.js';
import { asyncHandler, paramStr } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { accountsService } from './accounts.service.js';

export const accountsRouter = Router();
accountsRouter.use(authenticate, requireOrg);

accountsRouter.get(
  '/projects/:projectId/accounts',
  requirePermission('accounts:view'),
  asyncHandler(async (req, res) => {
    const asOfDate = typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined;
    const data = await accountsService.getProjectAccounts(req.ctx!, paramStr(req.params.projectId), { asOfDate });
    res.json(serializeJsonSafe(data));
  })
);

accountsRouter.post(
  '/projects/:projectId/customer-advances',
  requirePermission('accounts:customer_advance'),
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
    const payment = await accountsService.recordCustomerAdvance(req.ctx!, paramStr(req.params.projectId), body);
    res.status(201).json(serializeJsonSafe({ payment }));
  })
);
