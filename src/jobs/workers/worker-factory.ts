import { Worker, type Job, type Processor, type WorkerOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from '../../config/logger.js';
import { createRedisClient } from '../../config/redis.js';
import type { QueueName } from '../queues/queue-names.js';

export interface CreateWorkerConfig<TData, TResult> {
  queueName: QueueName;
  processor: Processor<TData, TResult>;
  concurrency?: number;
  lockDurationMs?: number;
}

export class WorkerRegistry {
  private readonly workers: Worker[] = [];
  private connection: Redis | null = null;

  private async ensureConnection(): Promise<Redis> {
    if (!this.connection) {
      this.connection = createRedisClient('bullmq-workers');
      await this.connection.connect();
    }
    return this.connection;
  }

  async registerWorker<TData = unknown, TResult = void>({
    queueName,
    processor,
    concurrency = 5,
    lockDurationMs = 30_000,
  }: CreateWorkerConfig<TData, TResult>): Promise<Worker<TData, TResult>> {
    const connection = await this.ensureConnection();

    const options: WorkerOptions = {
      connection,
      concurrency,
      lockDuration: lockDurationMs,
    };

    const worker = new Worker<TData, TResult>(queueName, processor, options);

    worker.on('completed', (job: Job<TData, TResult>) => {
      logger.debug({ queue: queueName, jobId: job.id }, 'BullMQ job completed');
    });

    worker.on('failed', (job: Job<TData, TResult> | undefined, error: Error) => {
      logger.error(
        {
          err: error,
          queue: queueName,
          jobId: job?.id,
          attemptsMade: job?.attemptsMade,
        },
        'BullMQ job failed',
      );
    });

    worker.on('error', (error: Error) => {
      logger.error({ err: error, queue: queueName }, 'BullMQ worker error');
    });

    this.workers.push(worker);
    logger.info({ queue: queueName, concurrency }, 'BullMQ worker registered');
    return worker;
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((worker) => worker.close()));
    this.workers.length = 0;

    if (this.connection && this.connection.status !== 'end') {
      await this.connection.quit().catch(() => {
        this.connection?.disconnect();
      });
      this.connection = null;
    }

    logger.info('BullMQ workers closed');
  }
}

export const workerRegistry = new WorkerRegistry();

