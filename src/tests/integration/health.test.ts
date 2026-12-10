import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';

describe('System health, readiness, and error handling endpoints', () => {
  it('GET /health returns 200 with standardized envelope and X-Request-Id header', async () => {
    const app = createApp({
      mountBetterAuth: false,
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 2 }),
      checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    });

    const response = await request(app).get('/health').set('X-Request-Id', 'req-trace-123');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toBe('req-trace-123');
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe('ok');
    expect(response.body.data.service).toBe('ishaara-backend');
    expect(response.body.meta.requestId).toBe('req-trace-123');
  });

  it('GET /health/ready returns 200 when PostgreSQL and Redis are healthy', async () => {
    const app = createApp({
      mountBetterAuth: false,
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 3 }),
      checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 2 }),
    });

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.status).toBe('ready');
    expect(response.body.data.checks.postgres.status).toBe('up');
    expect(response.body.data.checks.redis.status).toBe('up');
  });

  it('GET /health/ready returns 503 when Redis or PostgreSQL is down', async () => {
    const app = createApp({
      mountBetterAuth: false,
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 2 }),
      checkRedisHealth: () =>
        Promise.resolve({ status: 'down', latencyMs: 5, message: 'ECONNREFUSED' }),
    });

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(response.body.data.status).toBe('not_ready');
    expect(response.body.data.checks.redis.status).toBe('down');
  });

  it('returns 404 ROUTE_NOT_FOUND for unknown routes and 400 INVALID_JSON for malformed payloads', async () => {
    const app = createApp({ mountBetterAuth: false });

    const notFoundRes = await request(app).get('/api/v1/non-existent');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.error.code).toBe('ROUTE_NOT_FOUND');

    const badJsonRes = await request(app)
      .post('/api/v1/system/info')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.success).toBe(false);
    expect(badJsonRes.body.error.code).toBe('INVALID_JSON');
  });

  it('serves OpenAPI 3.1 document at /api/v1/openapi.json', async () => {
    const app = createApp({ mountBetterAuth: false });

    const response = await request(app).get('/api/v1/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe('3.1.0');
    expect(response.body.info.title).toBe('ISHAARA Backend API');
    expect(response.body.paths['/health']).toBeDefined();
    expect(response.body.paths['/health/ready']).toBeDefined();
  });
});

