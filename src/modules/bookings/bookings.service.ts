import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AppException, ResourceNotFoundException, ValidationException } from '@/common/exceptions';
import { PrismaService } from '@/prisma/prisma.service';
import { BookingRedisService } from './services/booking-redis.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';

export const HOLD_TTL_MS = 15 * 60 * 1000;
export const BOOKING_HOLD_QUEUE = 'booking-hold';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingRedis: BookingRedisService,
    @InjectQueue(BOOKING_HOLD_QUEUE) private readonly holdQueue: Queue,
  ) {}

  async hold(userId: number, dto: CreateBookingDto) {
    const { auditoriumId } = await this.assertScreeningBookable(dto.screeningId);
    await this.assertSeatsBookable(dto.seatIds, auditoriumId);

    const reserved = await this.bookingRedis.reserveSeats(dto.screeningId, dto.seatIds);
    if (!reserved) {
      throw new AppException('One or more seats are no longer available', HttpStatus.CONFLICT);
    }

    let booking: { id: number; status: string; expiresAt: Date; screeningId: number };
    try {
      booking = await this.createHold(userId, dto);
    } catch (err) {
      await this.bookingRedis.releaseSeats(dto.screeningId, dto.seatIds);
      throw err;
    }

    await this.holdQueue.add(
      'expire-hold',
      { bookingId: booking.id, screeningId: dto.screeningId, seatIds: dto.seatIds },
      { delay: HOLD_TTL_MS },
    );

    return booking;
  }

  private async assertScreeningBookable(screeningId: number) {
    const screening = await this.prisma.screening.findUnique({
      where: { id: screeningId },
      select: { auditoriumId: true, startsAt: true },
    });
    if (!screening) throw new ResourceNotFoundException('Screening', screeningId);
    if (screening.startsAt <= new Date()) {
      throw new ValidationException('Screening has already started');
    }
    return screening;
  }

  private async assertSeatsBookable(seatIds: number[], auditoriumId: number) {
    const seats = await this.prisma.seat.findMany({
      where: { id: { in: seatIds }, auditoriumId, status: { not: 'DELETED' } },
      select: { status: true },
    });
    if (seats.length !== seatIds.length) {
      throw new ValidationException('One or more seats do not belong to this auditorium');
    }
    if (seats.some((s) => s.status !== 'ACTIVE')) {
      throw new ValidationException('One or more seats are out of service');
    }
  }

  private async createHold(userId: number, dto: CreateBookingDto) {
    const expiresAt = new Date(Date.now() + HOLD_TTL_MS);

    // A racing request for the same seat violates @@unique([screeningId, seatId]);
    // PrismaExceptionFilter turns that P2002 into a 409.
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.create({
        data: {
          userId,
          screeningId: dto.screeningId,
          status: 'HOLD',
          expiresAt,
        },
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
