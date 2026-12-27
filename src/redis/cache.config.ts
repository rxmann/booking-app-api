/**
 * Central cache configuration.
 *
 * All TTL values are in seconds. CacheService adds a small random jitter (up to
 * CACHE_JITTER_MAX_SEC) to avoid a thundering-herd when many keys expire together.
 *
 * Adding a new cached endpoint:
 *   1. Add a TTL entry under the relevant namespace below.
 *   2. Call cacheService.getOrSet() in the service method.
 *   3. Call cacheService.invalidate(ns) in the matching write path.
 *
 * Namespaces: each has a version key in Redis (cache:<ns>:__ver). Calling
 * invalidate() increments that version; old keys are orphaned and expire by TTL.
 */

export const CACHE_JITTER_MAX_SEC = 30;

export const CACHE = {
  movies: {
    /** Redis key prefix / invalidation scope */
    ns: 'movies',
    /** GET /movies — paginated list */
    list: 600,
    /** GET /movies/:id */
    detail: 600,
    /** GET /movies/:id/theatres — upcoming theatres for a movie */
    theatres: 300,
    /** GET /movies/:id/theatres/:theatreId/screenings — timeslots */
    timeslots: 300,
  },
  theatres: {
    ns: 'theatres',
    /** GET /theatres — paginated list */
    list: 600,
    /** GET /theatres/:id */
    detail: 600,
  },
  screenings: {
    ns: 'screenings',
    /** GET /screenings — paginated list */
    list: 60,
    /** GET /screenings/:id */
    detail: 120,
    /** GET /screenings/:id/seats — Phase 3 hotspot */
    seats: 10,
  },
} as const;

export type CacheNs = (typeof CACHE)[keyof typeof CACHE]['ns'];
