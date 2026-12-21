import { Injectable } from '@nestjs/common';
import { RedisService } from '@/redis/redis.service';

const HOLD_TTL_SECONDS = 15 * 60;

@Injectable()
export class BookingRedisService {
  constructor(private readonly redis: RedisService) {}

  /**
   * Seed the available-seat set for a screening.
   * Called when a screening is created or on cold-start.
   * Idempotent: SADD ignores members already in the set.
   */
  async addAvailableSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    await this.redis.client.sadd(this.availableKey(screeningId), ...seatIds.map(String));
  }

  /**
   * Remove seats from the available set (e.g. soft-delete or maintenance toggle).
   */
  async removeAvailableSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    await this.redis.client.srem(this.availableKey(screeningId), ...seatIds.map(String));
  }

  /**
   * Atomically reserve seats for a screening.
   * Returns true if ALL seats were available and are now held.
   * Returns false if ANY seat was already taken — no seats are removed.
   */
  async reserveSeats(screeningId: number, seatIds: number[]): Promise<boolean> {
    const availableKey = this.availableKey(screeningId);
    const holdKeys = seatIds.map((id) => this.holdKey(screeningId, id));

    // Lua: check all seats exist in the available set first,
    // then atomically remove them and set per-seat TTL hold keys.
    const script = `
      local available = KEYS[1]
      local ttl = tonumber(ARGV[1])
      local n = tonumber(ARGV[2])

      for i = 1, n do
        if redis.call('SISMEMBER', available, ARGV[i + 2]) == 0 then
          return 0
        end
      end

      for i = 1, n do
        redis.call('SREM', available, ARGV[i + 2])
        redis.call('SET', KEYS[i + 1], '1', 'EX', ttl)
      end

      return 1
    `;

    const result = await this.redis.client.eval(
      script,
      1 + seatIds.length,
      availableKey,
      ...holdKeys,
      String(HOLD_TTL_SECONDS),
      String(seatIds.length),
      ...seatIds.map(String),
    );

    return result === 1;
  }

  /**
   * Release seats back to the available set (expiry, cancellation, or queue failure).
   */
  async releaseSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    const holdKeys = seatIds.map((id) => this.holdKey(screeningId, id));
    await Promise.all([
      this.redis.client.sadd(this.availableKey(screeningId), ...seatIds.map(String)),
      this.redis.client.del(...holdKeys),
    ]);
  }

  async availableSeats(screeningId: number): Promise<number[]> {
    const members = await this.redis.client.smembers(this.availableKey(screeningId));
    return members.map(Number);
  }

  private availableKey(screeningId: number): string {
    return `screening:${screeningId}:available`;
  }

  private holdKey(screeningId: number, seatId: number): string {
    return `seat:${screeningId}:${seatId}:hold`;
  }
}
