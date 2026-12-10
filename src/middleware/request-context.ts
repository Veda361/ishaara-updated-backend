import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

const REQUEST_ID_HEADER = 'x-request-id';

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header(REQUEST_ID_HEADER);
  const requestId =
    typeof incomingId === 'string' && incomingId.trim().length > 0
      ? incomingId.trim().slice(0, 128)
      : randomUUID();

  req.requestId = requestId;
  res.locals['requestId'] = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export const httpLoggerMiddleware = pinoHttp({
  logger,
  genReqId: (req) => (req as unknown as Request).requestId || randomUUID(),
  customLogLevel: (_req, res, error) => {
    if (error || res.statusCode >= 500) {
      return 'error';
    }
    if (res.statusCode >= 400) {
      return 'warn';
    }
    return 'info';
  },
  customProps: (req) => ({
    requestId: (req as unknown as Request).requestId,
  }),
  autoLogging: {
    ignore: (req) => req.url === '/health',
  },
});

