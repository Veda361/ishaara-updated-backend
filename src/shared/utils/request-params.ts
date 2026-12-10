import type { Request } from 'express';
import { BadRequestError } from '../errors/app-error.js';

export function getRequiredParam(req: Request, key: string): string {
  const value = req.params[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestError(`Missing or invalid route parameter "${key}"`);
  }
  return value;
}
