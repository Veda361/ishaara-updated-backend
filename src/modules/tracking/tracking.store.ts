import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { redisClient } from '../../config/redis.js';
import type { LiveLocationSnapshot } from './tracking.types.js';

export interface TrackingRedisStore {
  getLatestLocation(journeyId: string): Promise<LiveLocationSnapshot | null>;
  setLatestLocation(journeyId: string, snapshot: LiveLocationSnapshot): Promise<void>;
  shouldPersistHistoryPoint(journeyId: string, recordedAtMs: number): Promise<boolean>;
  markHistoryPointPersisted(journeyId: string, recordedAtMs: number): Promise<void>;
  getCachedEta<T>(cacheKey: string): Promise<T | null>;
  setCachedEta(cacheKey: string, value: unknown): Promise<void>;
}

const LATEST_KEY_PREFIX = 'ishaara:tracking:latest:';
const PERSIST_THROTTLE_PREFIX = 'ishaara:tracking:last_persist:';
const ETA_CACHE_PREFIX = 'ishaara:tracking:eta:';
const ETA_CACHE_TTL_SECONDS = 60;

export class RedisTrackingStore implements TrackingRedisStore {
  private isReady(): boolean {
    return redisClient.status === 'ready';
  }

  async getLatestLocation(journeyId: string): Promise<LiveLocationSnapshot | null> {
    if (!this.isReady()) {
      return null;
    }
    try {
      const raw = await redisClient.get(`${LATEST_KEY_PREFIX}${journeyId}`);
      return raw ? (JSON.parse(raw) as LiveLocationSnapshot) : null;
    } catch (error) {
      logger.warn({ err: error, journeyId }, 'Failed reading latest location from Redis');
      return null;
    }
  }

  async setLatestLocation(journeyId: string, snapshot: LiveLocationSnapshot): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      await redisClient.set(
        `${LATEST_KEY_PREFIX}${journeyId}`,
        JSON.stringify(snapshot),
        'EX',
        env.TRACKING_REDIS_TTL_SECONDS,
      );
    } catch (error) {
      logger.warn({ err: error, journeyId }, 'Failed writing latest location to Redis');
    }
  }

  async shouldPersistHistoryPoint(journeyId: string, recordedAtMs: number): Promise<boolean> {
    if (!this.isReady()) {
      return true;
    }
    try {
      const raw = await redisClient.get(`${PERSIST_THROTTLE_PREFIX}${journeyId}`);
      if (!raw) {
        return true;
      }
      const lastPersistedMs = Number(raw);
      return recordedAtMs - lastPersistedMs >= env.TRACKING_PERSIST_INTERVAL_SECONDS * 1000;
    } catch {
      return true;
    }
  }

  async markHistoryPointPersisted(journeyId: string, recordedAtMs: number): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      await redisClient.set(
        `${PERSIST_THROTTLE_PREFIX}${journeyId}`,
        String(recordedAtMs),
        'EX',
        env.TRACKING_REDIS_TTL_SECONDS,
      );
    } catch {
      // Non-critical throttle state
    }
  }

  async getCachedEta<T>(cacheKey: string): Promise<T | null> {
    if (!this.isReady()) {
      return null;
    }
    try {
      const raw = await redisClient.get(`${ETA_CACHE_PREFIX}${cacheKey}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  async setCachedEta(cacheKey: string, value: unknown): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      await redisClient.set(
        `${ETA_CACHE_PREFIX}${cacheKey}`,
        JSON.stringify(value),
        'EX',
        ETA_CACHE_TTL_SECONDS,
      );
    } catch {
      // Non-critical ETA cache failure
    }
  }
}

export const trackingRedisStore = new RedisTrackingStore();
