import { Injectable } from '@nestjs/common';
import { RedisService } from '@/redis/redis.service';
import { SeatAvailabilityService } from '@/redis/seat-availability.service';

const HOLD_TTL_SECONDS = 15 * 60;

/**
 * Owns the booking-hold Redis keys:
 *   seat:{screeningId}:{seatId}:hold   STRING  "1"  EX 900
 *
 * Available-set management (screening:{id}:available) is delegated to
 * SeatAvailabilityService so that screenings and auditoriums can also drive it.
 */
@Injectable()
export class BookingRedisService {
  constructor(
    private readonly redis: RedisService,
    private readonly seatAvailability: SeatAvailabilityService,
  ) {}

  /**
   * Atomically reserve seats for a screening.
   * Returns true if ALL requested seats were in the available set and are now held.
   * Returns false if ANY seat was unavailable — no seats are removed.
   *
   * The Lua script:
   *   1. Checks every seat is a member of the available set.
   *   2. Only if all pass: removes them from the set and sets a per-seat hold key (EX).
   */
  async reserveSeats(screeningId: number, seatIds: number[]): Promise<boolean> {
    const availableKey = this.seatAvailability.availableKey(screeningId);
    const holdKeys = seatIds.map((id) => this.holdKey(screeningId, id));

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
   * Release seats back to the available set and remove their hold keys.
   * Called on booking expiry, cancellation, or a failed hold transaction rollback.
   */
  async releaseSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    const holdKeys = seatIds.map((id) => this.holdKey(screeningId, id));
    await Promise.all([
      this.seatAvailability.addAvailableSeats(screeningId, seatIds),
      this.redis.client.del(...holdKeys),
    ]);
  }

  private holdKey(screeningId: number, seatId: number): string {
    return `seat:${screeningId}:${seatId}:hold`;
  }
}
