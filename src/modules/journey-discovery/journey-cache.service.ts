import { createHash } from 'node:crypto';
import { logger } from '../../config/logger.js';
import { redisClient } from '../../config/redis.js';

const SEARCH_VERSION_KEY = 'ishaara:journey:search:version';
const SEARCH_CACHE_TTL_SECONDS = 30;
const ROUTE_DETOUR_CACHE_TTL_SECONDS = 300;

export interface JourneySearchCache {
  getCachedSearch<T>(queryFingerprint: string): Promise<T | null>;
  setCachedSearch(queryFingerprint: string, value: unknown): Promise<void>;
  invalidateSearchCache(): Promise<void>;
  getCachedDetour<T>(key: string): Promise<T | null>;
  setCachedDetour(key: string, value: unknown): Promise<void>;
}

export function hashSearchFingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export class RedisJourneySearchCache implements JourneySearchCache {
  private isReady(): boolean {
    return redisClient.status === 'ready';
  }

  private async getVersion(): Promise<string> {
    if (!this.isReady()) {
      return '0';
    }
    const ver = await redisClient.get(SEARCH_VERSION_KEY);
    return ver ?? '1';
  }

  async getCachedSearch<T>(queryFingerprint: string): Promise<T | null> {
    if (!this.isReady()) {
      return null;
    }
    try {
      const version = await this.getVersion();
      const raw = await redisClient.get(`ishaara:journey:search:v${version}:${queryFingerprint}`);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch (error) {
      logger.warn({ err: error }, 'Redis search cache read failed');
      return null;
    }
  }

  async setCachedSearch(queryFingerprint: string, value: unknown): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      const version = await this.getVersion();
      await redisClient.set(
        `ishaara:journey:search:v${version}:${queryFingerprint}`,
        JSON.stringify(value),
        'EX',
        SEARCH_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      logger.warn({ err: error }, 'Redis search cache write failed');
    }
  }

  async invalidateSearchCache(): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      await redisClient.incr(SEARCH_VERSION_KEY);
    } catch (error) {
      logger.warn({ err: error }, 'Failed to invalidate journey search cache version');
    }
  }

  async getCachedDetour<T>(key: string): Promise<T | null> {
    if (!this.isReady()) {
      return null;
    }
    try {
      const raw = await redisClient.get(`ishaara:journey:detour:${key}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  async setCachedDetour(key: string, value: unknown): Promise<void> {
    if (!this.isReady()) {
      return;
    }
    try {
      await redisClient.set(
        `ishaara:journey:detour:${key}`,
        JSON.stringify(value),
        'EX',
        ROUTE_DETOUR_CACHE_TTL_SECONDS,
      );
    } catch {
      // Non-critical cache failure
    }
  }
}

export const journeySearchCache = new RedisJourneySearchCache();
