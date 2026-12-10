import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from '../../config/logger.js';
import { createRedisClient } from '../../config/redis.js';
import {
  ALL_QUEUE_NAMES,
  DEFAULT_JOB_OPTIONS,
  QUEUE_SPECIFIC_OPTIONS,
  type QueueName,
} from './queue-names.js';

export class QueueRegistry {
  private readonly queues = new Map<QueueName, Queue>();
  private connection: Redis | null = null;

  async initialize(): Promise<void> {
    if (this.queues.size > 0) {
      return;
    }

    this.connection = createRedisClient('bullmq-queues');
    await this.connection.connect();

    for (const queueName of ALL_QUEUE_NAMES) {
      const queue = new Queue(queueName, {
        connection: this.connection,
        defaultJobOptions: {
          ...DEFAULT_JOB_OPTIONS,
          ...QUEUE_SPECIFIC_OPTIONS[queueName],
        },
      });

      queue.on('error', (error: Error) => {
        logger.error({ err: error, queue: queueName }, 'BullMQ queue error');
      });

      this.queues.set(queueName, queue);
    }

    logger.info({ queueCount: this.queues.size }, 'BullMQ queues initialized');
  }

  getQueue(name: QueueName): Queue {
    const queue = this.queues.get(name);
    if (!queue) {
      throw new Error(`Queue "${name}" is not initialized`);
    }
    return queue;
  }

  async close(): Promise<void> {
    await Promise.all(Array.from(this.queues.values()).map((queue) => queue.close()));
    this.queues.clear();

    if (this.connection && this.connection.status !== 'end') {
      await this.connection.quit().catch(() => {
        this.connection?.disconnect();
      });
      this.connection = null;
    }

    logger.info('BullMQ queues closed');
  }
}

export const queueRegistry = new QueueRegistry();

