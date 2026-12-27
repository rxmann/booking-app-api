import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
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
  ) {
    super();
  }

  async process(job: Job<ExpireHoldPayload>): Promise<void> {
    if (job.name !== 'expire-hold') return;

    const { bookingId, screeningId, seatIds } = job.data;

    // Atomically flip status and free the seat rows so they can be rebooked.
    // updateMany only matches HOLD so a confirmed or already-expired booking is a no-op.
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
}
