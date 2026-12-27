import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { SeatAvailabilityService } from '@/redis/seat-availability.service';
import { BookingRedisService } from '../services/booking-redis.service.js';
import { BOOKING_HOLD_QUEUE } from '../bookings.service.js';

interface ExpireHoldPayload {
  bookingId: number;
  screeningId: number;
  seatIds: number[];
}

@Processor(BOOKING_HOLD_QUEUE)
export class BookingHoldProcessor extends WorkerHost {
  private readonly logger = new Logger(BookingHoldProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingRedis: BookingRedisService,
    private readonly seatAvailability: SeatAvailabilityService,
  ) {
    super();
  }

  /** Primary expiry path: fired by BullMQ delayed job created in BookingsService.hold(). */
  async process(job: Job<ExpireHoldPayload>): Promise<void> {
    if (job.name !== 'expire-hold') return;

    const { bookingId, screeningId, seatIds } = job.data;

    // Atomically flip status and free the seat rows so they can be rebooked.
    // updateMany only matches HOLD so a paid or already-expired booking is a no-op.
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.booking.updateMany({
        where: { id: bookingId, status: 'HOLD' },
        data: { status: 'EXPIRED' },
      });
      if (updated.count > 0) {
        await tx.bookingSeat.deleteMany({ where: { bookingId } });
      }
      return updated;
    });

    if (result.count > 0) {
      await this.bookingRedis.releaseSeats(screeningId, seatIds);
      this.logger.log(`Booking ${bookingId} expired — ${seatIds.length} seat(s) released`);
    }
  }

  /**
   * Safety-net sweep: catches HOLD bookings whose BullMQ job was lost
   * (Redis restart without AOF, crash during job creation, etc.).
   * Runs every 5 minutes; only acts on bookings past their expiresAt.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweepExpiredHolds(): Promise<void> {
    const stale = await this.prisma.booking.findMany({
      where: { status: 'HOLD', expiresAt: { lt: new Date() } },
      select: {
        id: true,
        screeningId: true,
        bookingSeats: { select: { seatId: true } },
      },
    });

    if (stale.length === 0) return;

    for (const booking of stale) {
      await this.prisma.$transaction(async (tx) => {
        await tx.bookingSeat.deleteMany({ where: { bookingId: booking.id } });
        await tx.booking.update({ where: { id: booking.id }, data: { status: 'EXPIRED' } });
      });

      // Only release Redis seats if the screening is still live (meta key present).
      // If EXPIREAT already fired, keys are gone and SADD would create an orphaned key.
      const meta = await this.seatAvailability.getMeta(booking.screeningId);
      if (meta) {
        const seatIds = booking.bookingSeats.map((bs) => bs.seatId);
        if (seatIds.length > 0) {
          await this.bookingRedis.releaseSeats(booking.screeningId, seatIds);
        }
      }

      this.logger.warn(`Sweep expired hold for booking ${booking.id}`);
    }
  }
}
