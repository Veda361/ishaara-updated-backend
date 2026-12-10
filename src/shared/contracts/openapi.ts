import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export const openApiRegistry = new OpenAPIRegistry();

const healthDataSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number(),
  timestamp: z.string(),
});

const dependencyCheckSchema = z.object({
  status: z.enum(['up', 'down']),
  latencyMs: z.number().optional(),
  message: z.string().optional(),
});

const readinessDataSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    postgres: dependencyCheckSchema,
    redis: dependencyCheckSchema,
  }),
  timestamp: z.string(),
});

const apiSuccessEnvelope = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    success: z.literal(true),
    message: z.string(),
    data: dataSchema,
    meta: z.record(z.string(), z.unknown()),
  });

openApiRegistry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Liveness probe',
  description: 'Returns process liveness status without hitting external dependencies.',
  responses: {
    200: {
      description: 'Application process is alive',
      content: {
        'application/json': {
          schema: apiSuccessEnvelope(healthDataSchema),
        },
      },
    },
  },
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/health/ready',
  tags: ['System'],
  summary: 'Readiness probe',
  description: 'Verifies connectivity to PostgreSQL and Redis before accepting traffic.',
  responses: {
    200: {
      description: 'All critical dependencies are reachable',
      content: {
        'application/json': {
          schema: apiSuccessEnvelope(readinessDataSchema),
        },
      },
    },
    503: {
      description: 'One or more critical dependencies are unreachable',
    },
  },
});

export function buildOpenApiDocument(serverUrl: string) {
  const generator = new OpenApiGeneratorV31(openApiRegistry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'ISHAARA Backend API',
      version: '0.1.0',
      description:
        'Centralized Modular Monolith API for ISHAARA Passenger App, Driver App, and Agency Owner Dashboard.',
    },
    servers: [
      {
        url: serverUrl,
        description: 'Configured application server',
      },
    ],
  });
}
