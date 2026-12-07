import { Router } from 'express';
import { REPORT_TYPES, ReportType } from '@zoltree/shared';
import { AppError, asyncHandler } from '../../infrastructure/errors.js';
import { authenticate, requireOrg, requirePermission } from '../../middleware/auth.js';
import { reportsService } from './reports.service.js';

export const reportsRouter = Router();
reportsRouter.use(authenticate, requireOrg, requirePermission('reports:export'));

reportsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ reports: REPORT_TYPES });
  })
);

reportsRouter.get(
  '/:reportType',
  asyncHandler(async (req, res) => {
    const reportType = req.params.reportType as ReportType;
    if (!REPORT_TYPES.includes(reportType)) {
      throw new AppError(400, 'INVALID_REPORT_TYPE', `Unsupported report type: ${reportType}`);
    }
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'pdf';
    const preview = req.query.preview === 'json';

    const filters = {
      projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
      workerId: typeof req.query.workerId === 'string' ? req.query.workerId : undefined,
      categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined,
      vendorId: typeof req.query.vendorId === 'string' ? req.query.vendorId : undefined,
      paymentMethod: typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    };

    if (preview) {
      const table = await reportsService.buildReportTable(req.ctx!, reportType, filters);
      res.json(table);
      return;
    }

    const result = await reportsService.generateReport(req.ctx!, reportType, format, filters);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
    res.send(result.buffer);
  })
);
