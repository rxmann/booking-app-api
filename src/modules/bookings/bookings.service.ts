import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AppException, ResourceNotFoundException, ValidationException } from '@/common/exceptions';
import { pageArgs, paginated } from '@/common/pagination/paginated';
import { PaginationQueryDto } from '@/common/pagination/pagination-query.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { ScreeningsService } from '../screenings/screenings.service.js';
import { BookingRedisService } from './services/booking-redis.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { PayBookingDto } from './dto/pay-booking.dto.js';

export const HOLD_TTL_MS = 2 * 60 * 1000;
export const BOOKING_HOLD_QUEUE = 'booking-hold';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingRedis: BookingRedisService,
    private readonly screenings: ScreeningsService,
    @InjectQueue(BOOKING_HOLD_QUEUE) private readonly holdQueue: Queue,
  ) {}

  async findAll(userId: number, query: PaginationQueryDto) {
    const { skip, take } = pageArgs(query);
    const [items, total] = await Promise.all([
      this.prisma.booking.findMany({
        where: { userId },
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          screening: {
            select: {
              id: true,
              startsAt: true,
              endsAt: true,
              price: true,
              movie: { select: { id: true, title: true, durationMinutes: true } },
            },
          },
          bookingSeats: {
            select: { seat: { select: { id: true, row: true, number: true } } },
          },
        },
      }),
      this.prisma.booking.count({ where: { userId } }),
    ]);

    return paginated(
      items.map(({ bookingSeats, ...rest }) => ({
        ...rest,
        seats: bookingSeats.map((bs) => bs.seat),
      })),
      total,
      query,
    );
  }

  /**
   * Reserve seats for a screening.
   *
   * Hot path (Redis warm): 1 DB read (seat membership check) before the write.
   * Cold start (Redis wiped): 2 DB reads (seat check + rebuild), then Redis-first.
   */
  async hold(userId: number, dto: CreateBookingDto) {
    // 1. Validate screening via Redis (falls back to DB on cold start).
    const meta = await this.screenings.ensureCacheWarm(dto.screeningId);
    if (meta.startsAt <= new Date()) {
      throw new ValidationException('Screening has already started');
    }

    // 2. Validate that all requested seats belong to this screening's auditorium.
    //    Redis only tracks ACTIVE seats; a seat from the wrong auditorium would
    //    return a confusing 409 "unavailable" rather than a clear 400.
    await this.assertSeatsInScreening(dto.seatIds, meta.auditoriumId);

    // 3. Atomically reserve seats — false means one or more aren't in the available set.
    const reserved = await this.bookingRedis.reserveSeats(dto.screeningId, dto.seatIds);
    if (!reserved) {
      throw new AppException('One or more seats are no longer available', HttpStatus.CONFLICT);
    }

    // 4. Write the hold to the DB. On failure: release seats and rethrow.
    let booking: { id: number; status: string; expiresAt: Date; screeningId: number };
    try {
      booking = await this.createHold(userId, dto);
    } catch (err) {
      await this.bookingRedis.releaseSeats(dto.screeningId, dto.seatIds);
      throw err;
    }

    // 5. Schedule expiry. On failure: release seats and cancel the hold so it doesn't
    //    ghost — no job means no expiry, which means the seat would stay locked forever.
    try {
      await this.holdQueue.add(
        'expire-hold',
        { bookingId: booking.id, screeningId: dto.screeningId, seatIds: dto.seatIds },
        { delay: HOLD_TTL_MS },
      );
    } catch (err) {
      await this.bookingRedis.releaseSeats(dto.screeningId, dto.seatIds);
      // Delete bookingSeats so the @@unique constraint doesn't permanently lock those seats.
      await this.prisma.$transaction(async (tx) => {
        await tx.bookingSeat.deleteMany({ where: { bookingId: booking.id } });
        await tx.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED' } });
      });
      throw new AppException(
        'Booking service temporarily unavailable — please try again',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return booking;
  }

  /**
   * Process payment for a HOLD booking, moving it to PAID.
   * The payment token is a stub — any non-empty value succeeds.
   * Uses updateMany so the predicate check and status flip are atomic,
   * eliminating the TOCTOU window where the expire-hold job could race.
   */
  async pay(userId: number, bookingId: number, _dto: PayBookingDto) {
    // TODO: replace stub with real payment gateway call before moving to production.

    const result = await this.prisma.booking.updateMany({
      where: { id: bookingId, userId, status: 'HOLD', expiresAt: { gt: new Date() } },
      data: { status: 'PAID' },
    });

    if (result.count === 0) {
      const booking = await this.prisma.booking.findFirst({
        where: { id: bookingId, userId },
        select: { id: true, status: true },
      });
      if (!booking) throw new ResourceNotFoundException('Booking', bookingId);
      throw new AppException(
        booking.status === 'HOLD'
          ? 'Payment window has expired — please rebook'
          : `Booking is already ${booking.status.toLowerCase()}`,
        HttpStatus.CONFLICT,
      );
    }

    return this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, status: true, screeningId: true },
    });
  }

  /** Cancel a HOLD or CONFIRMED booking and release its seats. */
  async cancel(userId: number, bookingId: number) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, userId },
      select: {
        id: true,
        status: true,
        screeningId: true,
        screening: { select: { startsAt: true } },
        bookingSeats: { select: { seatId: true } },
      },
    });
    if (!booking) throw new ResourceNotFoundException('Booking', bookingId);

    if (booking.status === 'CANCELLED' || booking.status === 'EXPIRED') {
      throw new AppException(
        `Booking is already ${booking.status.toLowerCase()}`,
        HttpStatus.CONFLICT,
      );
    }
    // TODO: PAID cancellations will need a refund path before this is production-ready.

    const seatIds = booking.bookingSeats.map((bs) => bs.seatId);

    // Delete seat rows first so the @@unique constraint is cleared before anyone retries.
    await this.prisma.$transaction(async (tx) => {
      await tx.bookingSeat.deleteMany({ where: { bookingId } });
      await tx.booking.update({ where: { id: bookingId }, data: { status: 'CANCELLED' } });
    });

    // Skip Redis release if the screening has already started: its keys were cleaned up
    // by EXPIREAT, and an SADD here would create an orphaned key with no TTL.
    if (seatIds.length > 0 && booking.screening.startsAt > new Date()) {
      await this.bookingRedis.releaseSeats(booking.screeningId, seatIds);
    }
  }

  // ── private ────────────────────────────────────────────────────────────────

  private async assertSeatsInScreening(seatIds: number[], auditoriumId: number): Promise<void> {
    const count = await this.prisma.seat.count({
      where: { id: { in: seatIds }, auditoriumId },
    });
    if (count !== seatIds.length) {
      throw new ValidationException('One or more seats do not belong to this screening');
    }
  }

  private async createHold(userId: number, dto: CreateBookingDto) {
    const expiresAt = new Date(Date.now() + HOLD_TTL_MS);

    // A racing request for the same seat violates @@unique([screeningId, seatId]).
    // PrismaExceptionFilter turns P2002 into a 409.
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.create({
        data: { userId, screeningId: dto.screeningId, status: 'HOLD', expiresAt },
        select: { id: true, status: true, expiresAt: true, screeningId: true },
      });

      await tx.bookingSeat.createMany({
        data: dto.seatIds.map((seatId) => ({
          bookingId: booking.id,
          seatId,
          screeningId: dto.screeningId,
        })),
      });

      return booking;
    });
  }
}
