export const ORG_ROLES = [
  'OWNER',
  'PROJECT_MANAGER',
  'SITE_SUPERVISOR',
  'ACCOUNTANT',
  'CLIENT',
] as const;

export type OrgRole = (typeof ORG_ROLES)[number];

export type Permission =
  | 'org:manage_settings'
  | 'org:manage_members'
  | 'projects:create'
  | 'projects:edit'
  | 'projects:archive'
  | 'projects:capture_location'
  | 'workers:read'
  | 'workers:read_sensitive_bank'
  | 'workers:create'
  | 'workers:edit'
  | 'workers:manage_rates'
  | 'workers:adjust_balance'
  | 'attendance:mark'
  | 'attendance:edit_unpaid'
  | 'attendance:override_cross_project'
  | 'attendance:reverse'
  | 'group_labour:create'
  | 'worker_payments:create'
  | 'worker_payments:advance'
  | 'purchases:create'
  | 'purchases:pay_vendor'
  | 'accounts:view'
  | 'accounts:customer_advance'
  | 'invoices:view'
  | 'invoices:manage'
  | 'invoices:issue'
  | 'invoices:record_payment'
  | 'reports:export'
  | 'site_logs:write'
  | 'attachments:upload'
  | 'dashboard:company';

const ROLE_PERMISSIONS: Record<OrgRole, Set<Permission>> = {
  OWNER: new Set<Permission>([
    'org:manage_settings',
    'org:manage_members',
    'projects:create',
    'projects:edit',
    'projects:archive',
    'projects:capture_location',
    'workers:read',
    'workers:read_sensitive_bank',
    'workers:create',
    'workers:edit',
    'workers:manage_rates',
    'workers:adjust_balance',
    'attendance:mark',
    'attendance:edit_unpaid',
    'attendance:override_cross_project',
    'attendance:reverse',
    'group_labour:create',
    'worker_payments:create',
    'worker_payments:advance',
    'purchases:create',
    'purchases:pay_vendor',
    'accounts:view',
    'accounts:customer_advance',
    'invoices:view',
    'invoices:manage',
    'invoices:issue',
    'invoices:record_payment',
    'reports:export',
    'site_logs:write',
    'attachments:upload',
    'dashboard:company',
  ]),
  PROJECT_MANAGER: new Set<Permission>([
    'projects:create',
    'projects:edit',
    'projects:archive',
    'projects:capture_location',
    'workers:read',
    'workers:read_sensitive_bank',
    'workers:create',
    'workers:edit',
    'workers:manage_rates',
    'workers:adjust_balance',
    'attendance:mark',
    'attendance:edit_unpaid',
    'attendance:override_cross_project',
    'attendance:reverse',
    'group_labour:create',
    'worker_payments:create',
    'worker_payments:advance',
    'purchases:create',
    'purchases:pay_vendor',
    'accounts:view',
    'accounts:customer_advance',
    'invoices:view',
    'invoices:manage',
    'invoices:issue',
    'invoices:record_payment',
    'reports:export',
    'site_logs:write',
    'attachments:upload',
    'dashboard:company',
  ]),
  SITE_SUPERVISOR: new Set<Permission>([
    'projects:capture_location',
    'workers:read',
    'workers:create',
    'attendance:mark',
    'attendance:edit_unpaid',
    'group_labour:create',
    'purchases:create',
    'site_logs:write',
    'attachments:upload',
    'dashboard:company',
  ]),
  ACCOUNTANT: new Set<Permission>([
    'workers:read',
    'workers:read_sensitive_bank',
    'workers:create',
    'workers:edit',
    'workers:manage_rates',
    'workers:adjust_balance',
    'worker_payments:create',
    'worker_payments:advance',
    'purchases:create',
    'purchases:pay_vendor',
    'accounts:view',
    'accounts:customer_advance',
    'invoices:view',
    'invoices:manage',
    'invoices:issue',
    'invoices:record_payment',
    'reports:export',
    'attachments:upload',
    'dashboard:company',
  ]),
  CLIENT: new Set<Permission>(['invoices:view']),
};

export function hasPermission(role: OrgRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function getPermissionsForRole(role: OrgRole): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}
