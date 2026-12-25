import { Redis } from 'ioredis';
import { logger, metrics } from './observability.js';

/** Fails fast: when Redis is down, commands reject at once instead of queueing without bound. */
export function createRedis(url: string): Redis {
  const redis = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    connectTimeout: 2_000,
    commandTimeout: 250,
    retryStrategy: (n) => Math.min(200 * n, 3_000),
  });
  let down = false;
  redis.on('error', (err) => {
    if (!down) logger.warn({ err: err.message }, 'redis unavailable; running degraded');
    down = true;
  });
  redis.on('ready', () => {
    if (down) logger.info('redis recovered');
    down = false;
  });
  return redis;
}

/** Cache-aside JSON store in which every failure is a miss, never an error. */
export class JsonCache {
  constructor(
    private readonly redis: Redis,
    private readonly name: string,
  ) {}
  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(`${this.name}:${key}`);
      metrics.cache.inc({ cache: this.name, result: raw === null ? 'miss' : 'hit' });
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch {
      metrics.cache.inc({ cache: this.name, result: 'error' });
      return undefined;
    }
  }
  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.redis.set(`${this.name}:${key}`, JSON.stringify(value), 'EX', ttlSeconds).catch(() => {});
  }
}
