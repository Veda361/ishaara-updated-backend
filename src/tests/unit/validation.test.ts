import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler } from '../../middleware/error-handler.js';
import { requestContextMiddleware } from '../../middleware/request-context.js';
import { validateRequest } from '../../middleware/validation.js';
import { sendSuccess } from '../../shared/utils/response.js';

describe('Zod request validation middleware', () => {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());

  app.post(
    '/test/:id',
    validateRequest({
      params: z.object({ id: z.uuid() }),
      query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }),
      body: z.object({ pickupName: z.string().min(2) }),
    }),
    (req, res) => {
      sendSuccess(res, {
        params: res.locals['validated']?.params,
        query: res.locals['validated']?.query,
        body: req.body,
      });
    },
  );

  app.use(errorHandler);

  it('validates and coerces params, query, and body on valid requests', async () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const response = await request(app)
      .post(`/test/${validUuid}?limit=25`)
      .send({ pickupName: 'MG Road Metro' });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.query.limit).toBe(25);
    expect(response.body.data.body.pickupName).toBe('MG Road Metro');
  });

  it('returns standardized 422 VALIDATION_ERROR with field details on invalid input', async () => {
    const response = await request(app)
      .post('/test/not-a-uuid?limit=500')
      .send({ pickupName: 'A' });

    expect(response.status).toBe(422);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(response.body.error.details.length).toBe(3);
  });
});
