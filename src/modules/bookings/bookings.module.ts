import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module.js';
import { ScreeningsModule } from '../screenings/screenings.module.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService, BOOKING_HOLD_QUEUE } from './bookings.service.js';
import { BookingRedisService } from './services/booking-redis.service.js';
import { BookingHoldProcessor } from './processors/booking-hold.processor.js';

@Module({
  imports: [AuthModule, ScreeningsModule, BullModule.registerQueue({ name: BOOKING_HOLD_QUEUE })],
  controllers: [BookingsController],
  providers: [BookingsService, BookingRedisService, BookingHoldProcessor],
})
export class BookingsModule {}
