export * from './money.js';
export * from './wages.js';
export * from './timezone.js';
export * from './rbac.js';

export const DEFAULT_WORKER_CATEGORIES = [
  'Mason',
  'Helper',
  'Carpenter',
  'Electrician',
  'Plumber',
  'Painter',
  'General labour',
] as const;

export const REPORT_TYPES = [
  'worker-master-register',
  'daily-attendance',
  'weekly-attendance',
  'monthly-attendance',
  'worker-statement',
  'project-labour-statement',
  'worker-payment-history',
  'pending-wage-report',
  'worker-advance-report',
  'weekly-wage-settlement',
  'monthly-wage-settlement',
  'purchase-register',
  'vendor-outstanding',
  'daily-project-expense',
  'project-account-statement',
  'customer-invoice-register',
  'customer-outstanding',
  'budget-vs-actual',
  'company-financial-summary',
  'project-margin',
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];
