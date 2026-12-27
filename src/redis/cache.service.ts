import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service';
import { CACHE_JITTER_MAX_SEC } from './cache.config';

@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly redis: RedisService) {}

  /**
   * Cache-aside: return the cached value if present; otherwise run loader,
   * store the result, and return it.
   *
   * Keys are versioned per namespace so invalidate() requires no key scanning:
   *   cache:{ns}:v{version}:{key}
   *
   * Redis failures on read fall through to the loader; failures on write are
   * logged but do not prevent the response — Postgres is always the source of truth.
   */
  async getOrSet<T>(ns: string, key: string, ttlSec: number, loader: () => Promise<T>): Promise<T> {
    let cacheKey: string;

    try {
      const version = await this.getVersion(ns);
      cacheKey = this.buildKey(ns, version, key);

      const hit = await this.redis.client.get(cacheKey);
      if (hit !== null) {
        return JSON.parse(hit) as T;
      }
    } catch (err) {
      this.logger.warn(`Redis read failed — falling back to DB [${ns}:${key}]`, err);
      return loader();
    }

    // Cache miss: load from DB. Let the loader throw naturally (e.g. 404).
    const data = await loader();

    try {
      const ttl = ttlSec + Math.floor(Math.random() * CACHE_JITTER_MAX_SEC);
      await this.redis.client.setex(cacheKey, ttl, JSON.stringify(data));
    } catch (err) {
      this.logger.warn(`Redis write failed — data returned without caching [${ns}:${key}]`, err);
    }

    return data;
  }

  /**
   * Invalidate all keys under a namespace by bumping its version counter.
   * Old keys become unreachable and expire naturally via their TTL.
   * Safe to call even when Redis is down — logs and continues.
   */
  async invalidate(...namespaces: string[]): Promise<void> {
    await Promise.all(
      namespaces.map(async (ns) => {
        try {
          await this.redis.client.incr(this.versionKey(ns));
        } catch (err) {
          this.logger.warn(`Cache invalidation failed for namespace: ${ns}`, err);
        }
      }),
    );
  }

  // ── private helpers ────────────────────────────────────────────────────────

  private async getVersion(ns: string): Promise<number> {
    const v = await this.redis.client.get(this.versionKey(ns));
    return v === null ? 1 : parseInt(v, 10);
  }

  private buildKey(ns: string, version: number, key: string): string {
    return `cache:${ns}:v${version}:${key}`;
  }

  private versionKey(ns: string): string {
    return `cache:${ns}:__ver`;
  }
}
