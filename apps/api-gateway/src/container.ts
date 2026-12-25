import { createHash } from 'node:crypto';
import { CatalogueService } from '@ezcart/catalogue-service';
import { DeliveryService } from '@ezcart/delivery-service';
import { IdentityService } from '@ezcart/identity-service';
import { LocalLimiter, RedisLimiter, ResilientLimiter } from '@ezcart/api-rate-manager';
import { OrderService } from '@ezcart/order-service';
import { PromotionService } from '@ezcart/promotion-service';
import { DiscoveryService } from '@ezcart/search-integration-service';
import { SearchSmartAdapter } from '@ezcart/search-smart-adapter';
import { Database, JsonCache, createRedis, loadConfig, logger, metrics } from '@ezcart/shared';

/** SearchSmart dataset that infrastructure/database/seed/searchsmart-catalogue.json was exported from. */
export const SEARCHSMART_DATASET = { seed: 20260412, uniqueTermCount: 100_000 };

/** Composition root: the only place where services are wired to each other. */
export function createContainer(name: 'api' | 'worker') {
  const config = loadConfig();
  const db = new Database(config.DATABASE_URL, name === 'api' ? config.DB_POOL_MAX : 6, `ezcart-${name}`);
  const redis = createRedis(config.REDIS_URL);
  const catalogue = new CatalogueService(db);
  const identity = new IdentityService(db);
  const orders = new OrderService(db, catalogue);
  const delivery = new DeliveryService(db);
  const promotions = new PromotionService(db);
  const smart = new SearchSmartAdapter({ baseUrl: config.SEARCHSMART_URL, secret: config.PSEUDONYM_SECRET, dataset: SEARCHSMART_DATASET });
  const versionKey = 'catalogue:version';
  const discovery = new DiscoveryService(catalogue, promotions, smart, new JsonCache(redis, 'discovery'), {
    current: async () => (await redis.get(versionKey).catch(() => null)) ?? '0',
    bump: async () => {
      // Cached entries live 5 minutes at most, so staleness stays bounded if this call is lost.
      await redis
        .multi()
        .incr(versionKey)
        .expire(versionKey, 7 * 86_400)
        .exec()
        .catch(() => {});
    },
  });
  const limiter = new ResilientLimiter(
    RedisLimiter.create(redis, (s) => createHash('sha1').update(s).digest('hex')),
    new LocalLimiter(),
    (err) => {
      metrics.fallback.inc({ component: 'rate-limiter' });
      logger.warn({ err: (err as Error).message }, 'shared rate limiter unavailable; limiting per process');
    },
  );
  return { config, db, redis, catalogue, identity, orders, delivery, promotions, smart, discovery, limiter };
}
export type Container = ReturnType<typeof createContainer>;
/** Nest injection token for the container. */
export const CONTAINER = Symbol('container');
