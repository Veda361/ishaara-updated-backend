import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { ValidationError, type ErrorDetail } from '../shared/errors/app-error.js';

export interface RequestValidationSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

function formatZodIssues(issues: z.core.$ZodIssue[], source: string): ErrorDetail[] {
  return issues.map((issue) => ({
    field: [source, ...issue.path.map(String)].filter(Boolean).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

export function validateRequest(schemas: RequestValidationSchemas) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const errors: ErrorDetail[] = [];
    const validated: Record<string, unknown> = {};

    if (schemas.params) {
      const result = await schemas.params.safeParseAsync(req.params);
      if (!result.success) {
        errors.push(...formatZodIssues(result.error.issues, 'params'));
      } else {
        validated['params'] = result.data;
      }
    }

    if (schemas.query) {
      const result = await schemas.query.safeParseAsync(req.query);
      if (!result.success) {
        errors.push(...formatZodIssues(result.error.issues, 'query'));
      } else {
        validated['query'] = result.data;
      }
    }

    if (schemas.body) {
      const result = await schemas.body.safeParseAsync(req.body);
      if (!result.success) {
        errors.push(...formatZodIssues(result.error.issues, 'body'));
      } else {
        req.body = result.data;
        validated['body'] = result.data;
      }
    }

    if (errors.length > 0) {
      next(new ValidationError('Request validation failed', errors));
      return;
    }

    res.locals['validated'] = validated;
    next();
  };
}

export function getValidatedQuery<T>(res: Response, _schema?: z.ZodType<T>): T {
  const validated = res.locals['validated'] as { query?: T } | undefined;
  if (!validated || validated.query === undefined) {
    throw new Error('Validated query parameters are missing from res.locals');
  }
  return validated.query;
}
