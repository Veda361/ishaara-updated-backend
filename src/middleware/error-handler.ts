import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError, ValidationError } from '../shared/errors/app-error.js';
import type { ApiErrorResponse } from '../shared/types/api-response.js';

function isMalformedJsonSyntaxError(error: unknown): error is SyntaxError & { status: number } {
  return (
    error instanceof SyntaxError &&
    'status' in error &&
    (error as { status?: unknown }).status === 400
  );
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = (res.locals['requestId'] as string | undefined) ?? req.requestId;

  let normalizedError: AppError;

  if (error instanceof AppError) {
    normalizedError = error;
  } else if (error instanceof ZodError) {
    normalizedError = new ValidationError(
      'Request validation failed',
      error.issues.map((issue) => ({
        field: issue.path.map(String).join('.'),
        message: issue.message,
        code: issue.code,
      })),
    );
  } else if (isMalformedJsonSyntaxError(error)) {
    normalizedError = new AppError('Malformed JSON request payload', 400, 'INVALID_JSON');
  } else {
    normalizedError = new AppError(
      'Internal server error',
      500,
      'INTERNAL_SERVER_ERROR',
      [],
      false,
    );
  }

  if (normalizedError.statusCode >= 500 || !normalizedError.isOperational) {
    logger.error(
      {
        err: error,
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: normalizedError.statusCode,
      },
      'Unhandled or critical server error',
    );
  } else {
    logger.warn(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: normalizedError.statusCode,
        code: normalizedError.code,
      },
      normalizedError.message,
    );
  }

  const responseBody: ApiErrorResponse = {
    success: false,
    message:
      env.NODE_ENV === 'production' && !normalizedError.isOperational
        ? 'Internal server error'
        : normalizedError.message,
    error: {
      code: normalizedError.code,
      details: normalizedError.details,
    },
    ...(requestId ? { meta: { requestId } } : {}),
  };

  res.status(normalizedError.statusCode).json(responseBody);
}
