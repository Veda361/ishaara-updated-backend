import type { Response } from 'express';
import type { ApiMeta, ApiSuccessResponse, PaginationMeta } from '../shared/types/api-response.js';

export function sendSuccess(
  res: Response,
  data: unknown,
  message = 'Operation completed successfully',
  statusCode = 200,
  meta: ApiMeta = {},
): Response {
  const requestId = res.locals['requestId'] as string | undefined;
  const body: ApiSuccessResponse<unknown> = {
    success: true,
    message,
    data,
    meta: {
      ...(requestId ? { requestId } : {}),
      ...meta,
    },
  };
  return res.status(statusCode).json(body);
}

export function sendCreated(
  res: Response,
  data: unknown,
  message = 'Resource created successfully',
  meta: ApiMeta = {},
): Response {
  return sendSuccess(res, data, message, 201, meta);
}

export function sendPaginated(
  res: Response,
  data: unknown[],
  pagination: PaginationMeta,
  message = 'Resources retrieved successfully',
): Response {
  return sendSuccess(res, data, message, 200, { pagination });
}
