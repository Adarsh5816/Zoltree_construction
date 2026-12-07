import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/**
 * Recursively converts BigInt and Prisma Decimal values into JSON-safe strings.
 */
export function serializeJsonSafe<T>(value: T): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && value !== null && 'toFixed' in value && typeof (value as { toFixed: unknown }).toFixed === 'function') {
    return (value as { toString: () => string }).toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeJsonSafe(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = serializeJsonSafe(v);
    }
    return out;
  }
  return value;
}
