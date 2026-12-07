import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function paramStr(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function sanitizeDbError(msg: string): string {
  return msg.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DB_URL]').slice(0, 300);
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data',
        details: err.flatten(),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        error: {
          code: 'DUPLICATE_CONFLICT',
          message: 'Record already exists or violates uniqueness constraint',
          details: err.meta,
        },
      });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Referenced record not found' },
      });
      return;
    }
    if (['P1000', 'P1001', 'P1002', 'P1003', 'P2021', 'P2022'].includes(err.code)) {
      console.error('Database request error:', err.code, err.message);
      res.status(500).json({
        error: {
          code: `DB_${err.code}`,
          message: sanitizeDbError(err.message),
        },
      });
      return;
    }
    console.error('Database known error:', err.code, err.message);
    res.status(500).json({
      error: {
        code: `DB_${err.code}`,
        message: sanitizeDbError(err.message),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientUnknownRequestError) {
    console.error('Database unknown error:', err.message);
    res.status(500).json({
      error: {
        code: 'DB_UNKNOWN_ERROR',
        message: sanitizeDbError(err.message),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientValidationError) {
    console.error('Database validation error:', err.message);
    res.status(500).json({
      error: {
        code: 'DB_VALIDATION_ERROR',
        message: sanitizeDbError(err.message),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    console.error('Database initialization error:', err.errorCode, err.message);
    res.status(500).json({
      error: {
        code: err.errorCode ? `DB_${err.errorCode}` : 'DB_INIT_ERROR',
        message: sanitizeDbError(err.message),
      },
    });
    return;
  }

  console.error('Unhandled error:', err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message:
        err instanceof Error
          ? `${err.name}: ${sanitizeDbError(err.message)}`
          : 'An unexpected error occurred',
    },
  });
}
