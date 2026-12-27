import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

/** TTL for the auditorium seat layout cache. Invalidated eagerly on any seat change. */
const LAYOUT_TTL_SEC = 600;

export interface SeatRecord {
  id: number;
  row: string;
  number: number;
  type: string;
  status: string;
}

export interface ScreeningMeta {
  auditoriumId: number;
  startsAt: Date;
}

/**
 * Manages the three Redis keys that drive seat availability:
 *
 *   screening:{id}:meta          HASH  auditoriumId + startsAt (no TTL, deleted on screening remove)
 *   auditorium:{id}:layout       STRING JSON seat array (TTL 10 min, invalidated on seat change)
 *   screening:{id}:available     SET   IDs of seats still free to book (no TTL, managed by booking flow)
 *
 * The meta key is the cold-start sentinel: missing meta → Redis was wiped or screening
 * was never loaded → rebuild both meta and available set from DB.
 *
 * This service lives in RedisModule (@Global), so any service can inject it without
 * an explicit module import.
 */
@Injectable()
export class SeatAvailabilityService {
  constructor(private readonly redis: RedisService) {}

  // ── Screening meta ──────────────────────────────────────────────────────────

  async setMeta(screeningId: number, auditoriumId: number, startsAt: Date): Promise<void> {
    await this.redis.client.hset(this.metaKey(screeningId), {
      auditoriumId: String(auditoriumId),
      startsAt: startsAt.toISOString(),
    });
  }

  async getMeta(screeningId: number): Promise<ScreeningMeta | null> {
    const data = await this.redis.client.hgetall(this.metaKey(screeningId));
    if (!data?.auditoriumId) return null;
    return {
      auditoriumId: parseInt(data.auditoriumId, 10),
      startsAt: new Date(data.startsAt),
    };
  }

  async deleteMeta(screeningId: number): Promise<void> {
    await this.redis.client.del(this.metaKey(screeningId));
  }

  // ── Auditorium seat layout ──────────────────────────────────────────────────

  async setLayout(auditoriumId: number, seats: SeatRecord[]): Promise<void> {
    await this.redis.client.setex(
      this.layoutKey(auditoriumId),
      LAYOUT_TTL_SEC,
      JSON.stringify(seats),
    );
  }

  async getLayout(auditoriumId: number): Promise<SeatRecord[] | null> {
    const raw = await this.redis.client.get(this.layoutKey(auditoriumId));
    return raw ? (JSON.parse(raw) as SeatRecord[]) : null;
  }

  async invalidateLayout(auditoriumId: number): Promise<void> {
    await this.redis.client.del(this.layoutKey(auditoriumId));
  }

  // ── Available seat set ──────────────────────────────────────────────────────

  async addAvailableSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    await this.redis.client.sadd(this.availableKey(screeningId), ...seatIds.map(String));
  }

  async removeAvailableSeats(screeningId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    await this.redis.client.srem(this.availableKey(screeningId), ...seatIds.map(String));
  }

  async getAvailableSeats(screeningId: number): Promise<number[]> {
    const members = await this.redis.client.smembers(this.availableKey(screeningId));
    return members.map(Number);
  }

  async deleteAvailableSet(screeningId: number): Promise<void> {
    await this.redis.client.del(this.availableKey(screeningId));
  }

  /**
   * Set EXPIREAT on both screening keys so they self-clean after the show starts.
   * Safe to call multiple times (idempotent for a given startsAt).
   */
  async expireScreeningKeysAt(screeningId: number, startsAt: Date): Promise<void> {
    const unix = Math.floor(startsAt.getTime() / 1000);
    const nowUnix = Math.floor(Date.now() / 1000);

    if (unix <= nowUnix) {
      // Past screening: use a short TTL rather than EXPIREAT with a past timestamp,
      // which Redis would apply immediately (deleting the key), causing an infinite
      // coldStartRebuild loop on every subsequent request.
      await Promise.all([
        this.redis.client.expire(this.metaKey(screeningId), 60),
        this.redis.client.expire(this.availableKey(screeningId), 60),
      ]);
      return;
    }

    await Promise.all([
      this.redis.client.expireat(this.metaKey(screeningId), unix),
      this.redis.client.expireat(this.availableKey(screeningId), unix),
    ]);
  }

  // ── Key builders ────────────────────────────────────────────────────────────
  // Public: BookingRedisService references availableKey in its Lua script.

  availableKey(screeningId: number): string {
    return `screening:${screeningId}:available`;
  }

  private metaKey(screeningId: number): string {
    return `screening:${screeningId}:meta`;
  }

  private layoutKey(auditoriumId: number): string {
    return `auditorium:${auditoriumId}:layout`;
  }
}
